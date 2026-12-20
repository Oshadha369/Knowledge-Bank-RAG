<#
.SYNOPSIS
  Asks Oracle Cloud for ONE free Arm machine now and then, until one is available.

.DESCRIPTION
  Oracle's free Arm machines (VM.Standard.A1.Flex) are often "out of capacity". This script runs
  `oci compute instance launch` again every 15 minutes or so. It is built so that it cannot cost
  money and cannot upset Oracle's rate limits:

  - It only asks for the shape VM.Standard.A1.Flex, and refuses more than 2 OCPU or 12 GB (the
    Always Free allowance), so it cannot request anything that is not free.
  - It checks first that you have no machine with the same name, and stops at the first success,
    so it creates at most one machine.
  - It retries ONLY on "out of capacity". On "too many requests" it waits longer and longer. Any
    other error stops it at once and shows the message.
  - At least 10 minutes between tries (plus a random delay), and a limit on the number of tries.
  - It never prints keys. It only passes the path of your PUBLIC key file to Oracle.

  Needs the Oracle command-line tool (`oci`) set up with `oci setup config`. See
  docs/oracle-next-steps.md, "Optional: automatic retry".

.EXAMPLE
  .\retry-create-instance.ps1 -DryRun `
    -CompartmentId ocid1.tenancy.oc1..xxxx -AvailabilityDomain "AbCd:EU-FRANKFURT-1-AD-1" `
    -SubnetId ocid1.subnet.oc1..xxxx -ImageId ocid1.image.oc1..xxxx `
    -SshPublicKeyFile "$HOME\.ssh\kb-oracle.pub"
  Prints the command it would run and stops. Remove -DryRun to start trying.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory)] [string] $CompartmentId,
    [Parameter(Mandatory)] [string] $AvailabilityDomain,
    [Parameter(Mandatory)] [string] $SubnetId,
    [Parameter(Mandatory)] [string] $ImageId,
    [Parameter(Mandatory)] [string] $SshPublicKeyFile,
    [string] $DisplayName = "kb-backend",
    [ValidateRange(1, 2)] [int] $Ocpus = 1,
    [ValidateRange(1, 12)] [int] $MemoryGb = 4,
    [ValidateRange(50, 100)] [int] $BootVolumeGb = 50,
    # Leave empty to rotate FAULT-DOMAIN-1, 2 and 3 on each try.
    [ValidateSet("", "FAULT-DOMAIN-1", "FAULT-DOMAIN-2", "FAULT-DOMAIN-3")] [string] $FaultDomain = "",
    [ValidateRange(10, 120)] [int] $IntervalMinutes = 15,
    [ValidateRange(1, 200)] [int] $MaxAttempts = 96,
    [string] $Profile = "DEFAULT",
    [switch] $DryRun
)

$ErrorActionPreference = "Continue"
$Shape = "VM.Standard.A1.Flex"   # fixed on purpose: the only free Arm shape

if ($Ocpus -gt 2 -or $MemoryGb -gt 12) { throw "More than the Always Free allowance (2 OCPU, 12 GB)." }
if (-not (Get-Command oci -ErrorAction SilentlyContinue)) {
    throw "The 'oci' command was not found. Install Oracle's command-line tool first (docs/oracle-next-steps.md)."
}
if (-not (Test-Path -LiteralPath $SshPublicKeyFile)) { throw "Public key file not found: $SshPublicKeyFile" }
if ((Get-Content -LiteralPath $SshPublicKeyFile -TotalCount 1) -match "PRIVATE KEY") {
    throw "That is a PRIVATE key. Give the path of the .pub file (the public key)."
}

# Windows PowerShell 5.1 drops the double quotes inside an argument it passes to a program, so the
# shape size goes in a small temporary file (the oci tool reads "file://path").
$shapeFile = Join-Path ([System.IO.Path]::GetTempPath()) ("kb-shape-" + [guid]::NewGuid().ToString("N") + ".json")
[System.IO.File]::WriteAllText($shapeFile, '{"ocpus":' + $Ocpus + ',"memoryInGBs":' + $MemoryGb + '}')
$shapeConfig = "file://" + ($shapeFile -replace "\\", "/")

function Get-LaunchArguments([string] $domain) {
    $arguments = @(
        "compute", "instance", "launch", "--profile", $Profile,
        "--compartment-id", $CompartmentId,
        "--availability-domain", $AvailabilityDomain,
        "--shape", $Shape,
        "--shape-config", $shapeConfig,
        "--image-id", $ImageId,
        "--boot-volume-size-in-gbs", "$BootVolumeGb",
        "--subnet-id", $SubnetId,
        "--assign-public-ip", "true",
        "--ssh-authorized-keys-file", $SshPublicKeyFile,
        "--display-name", $DisplayName
    )
    if ($domain) { $arguments += @("--fault-domain", $domain) }
    return , $arguments
}

function Test-MachineExists {
    $raw = & oci compute instance list --profile $Profile --compartment-id $CompartmentId `
        --display-name $DisplayName --all 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) { throw "Could not list machines. Is 'oci setup config' done? Message: $raw" }
    $found = ($raw | ConvertFrom-Json).data | Where-Object { $_."lifecycle-state" -ne "TERMINATED" }
    return [bool]$found
}

try {
if ($DryRun) {
    Write-Host "Dry run. This is the command it would repeat (nothing is sent):"
    Write-Host ("oci " + ((Get-LaunchArguments $FaultDomain) -join " "))
    return
}

if (Test-MachineExists) { Write-Host "A machine named '$DisplayName' already exists. Nothing to do."; return }

$domains = if ($FaultDomain) { @($FaultDomain) } else { @("FAULT-DOMAIN-1", "FAULT-DOMAIN-2", "FAULT-DOMAIN-3") }
$tooMany = 0
for ($attempt = 1; $attempt -le $MaxAttempts; $attempt++) {
    $domain = $domains[($attempt - 1) % $domains.Count]
    Write-Host ("[{0}] Try {1} of {2} ({3}, {4} OCPU, {5} GB)" -f (Get-Date -Format "yyyy-MM-dd HH:mm"), $attempt, $MaxAttempts, $domain, $Ocpus, $MemoryGb)
    $text = & oci @(Get-LaunchArguments $domain) 2>&1 | Out-String

    if ($LASTEXITCODE -eq 0) {
        Write-Host "A machine was created. Open the Oracle console, Compute, Instances, and copy its public IP address."
        return
    }
    if ($text -match "(?i)out of (host )?capacity") {
        $tooMany = 0
        $wait = $IntervalMinutes * 60 + (Get-Random -Minimum 0 -Maximum 120)
        Write-Host "  No free capacity right now. Next try in $([math]::Round($wait / 60)) minutes."
    }
    elseif ($text -match "(?i)TooManyRequests|Too many requests|\b429\b") {
        $tooMany++
        $wait = [math]::Min(3600, $IntervalMinutes * 60 * [math]::Pow(2, $tooMany))
        Write-Host "  Oracle says too many requests. Waiting $([math]::Round($wait / 60)) minutes."
    }
    else {
        Write-Host "Stopped: Oracle answered with something other than 'no capacity'. Message:"
        Write-Host $text
        return
    }
    if ($attempt -lt $MaxAttempts) { Start-Sleep -Seconds $wait }
}
Write-Host "Gave up after $MaxAttempts tries. Run it again later."
}
finally {
    Remove-Item -LiteralPath $shapeFile -Force -ErrorAction SilentlyContinue
}
