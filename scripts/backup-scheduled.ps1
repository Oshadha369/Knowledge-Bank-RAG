<#
.SYNOPSIS
  One scheduled backup of the Knowledge Bank database: dump, lock with a passphrase, remove old ones.

.DESCRIPTION
  Runs scripts/backup-db.sh (pg_dump) inside a throw-away Docker container, so no PostgreSQL tools
  are needed on this computer. The plain dump never leaves the work folder: it is locked with
  kb_api.ops.backup_vault (AES-256-GCM) and deleted at once. Files older than the keep time are
  removed, but the newest three always stay. See docs/runbook.md section 4.

  Settings come from a file OUTSIDE the repository, one NAME=value per line (see
  docs/backup-settings.example). Values are never printed or put on a command line.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\backup-scheduled.ps1 -Settings C:\Users\me\kb-backup\settings.env
#>
param(
  [Parameter(Mandatory = $true)][string]$Settings
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$log = $null

function Write-Log([string]$text) {
  $line = '{0:yyyy-MM-ddTHH:mm:ssZ} {1}' -f [DateTime]::UtcNow, $text
  Write-Host $line
  if ($script:log) { Add-Content -LiteralPath $script:log -Value $line -Encoding UTF8 }
}

function Read-Settings([string]$path) {
  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "settings file not found: $path" }
  $found = @{}
  foreach ($raw in Get-Content -LiteralPath $path -Encoding UTF8) {
    $line = $raw.Trim()
    if ($line -eq '' -or $line.StartsWith('#')) { continue }
    $at = $line.IndexOf('=')
    if ($at -lt 1) { throw 'a settings line is not NAME=value' }
    $found[$line.Substring(0, $at).Trim()] = $line.Substring($at + 1).Trim()
  }
  return $found
}

$work = $null
try {
  $s = Read-Settings $Settings
  foreach ($name in 'PGHOST', 'PGUSER', 'PGPASSWORD', 'PGDATABASE', 'KB_BACKUP_PASSPHRASE', 'KB_BACKUP_FOLDER') {
    if (-not $s.ContainsKey($name) -or $s[$name] -eq '') { throw "the settings file has no $name" }
  }
  $folder = [IO.Path]::GetFullPath($s['KB_BACKUP_FOLDER'])
  if ($folder.StartsWith($repo, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'KB_BACKUP_FOLDER is inside the repository: choose a folder outside it'
  }
  $keepDays = if ($s.ContainsKey('KB_BACKUP_KEEP_DAYS')) { [int]$s['KB_BACKUP_KEEP_DAYS'] } else { 14 }
  # Supabase runs a recent PostgreSQL; pg_dump must be at least as new as the server.
  $image = if ($s.ContainsKey('KB_PG_IMAGE')) { $s['KB_PG_IMAGE'] } else { 'postgres:17' }

  New-Item -ItemType Directory -Force -Path $folder | Out-Null
  $script:log = Join-Path $folder 'backup.log'
  $work = Join-Path $folder ('.work-' + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Force -Path $work | Out-Null

  Write-Log 'backup started'
  # `-e NAME` with no value makes Docker read it from this process, so no secret is on a command line.
  $env:PGHOST = $s['PGHOST']; $env:PGUSER = $s['PGUSER']; $env:PGPASSWORD = $s['PGPASSWORD']
  $env:PGDATABASE = $s['PGDATABASE']
  $env:PGPORT = if ($s.ContainsKey('PGPORT')) { $s['PGPORT'] } else { '5432' }
  $env:PGSSLMODE = if ($s.ContainsKey('PGSSLMODE')) { $s['PGSSLMODE'] } else { 'require' }
  $dumpOut = & docker run --rm `
    -e PGHOST -e PGPORT -e PGUSER -e PGPASSWORD -e PGDATABASE -e PGSSLMODE `
    -v "${repo}\scripts\backup-db.sh:/backup-db.sh:ro" -v "${work}:/out" `
    $image sh /backup-db.sh /out
  if ($LASTEXITCODE -ne 0) { throw "pg_dump failed (exit $LASTEXITCODE); see the lines above" }
  $dumpName = (@($dumpOut) | Select-Object -Last 1).ToString().Trim() | Split-Path -Leaf
  $plain = Join-Path $work $dumpName
  if (-not (Test-Path -LiteralPath $plain)) { throw 'the dump file was not produced' }

  $env:KB_BACKUP_PASSPHRASE = $s['KB_BACKUP_PASSPHRASE']
  $sealed = Join-Path $folder ($dumpName + '.enc')
  Push-Location (Join-Path $repo 'apps\api')
  $env:PYTHONPATH = 'src'  # the server's code is not installed as a package
  try {
    & python -m uv run python -m kb_api.ops.backup_vault encrypt $plain $sealed --remove-source
    if ($LASTEXITCODE -ne 0) { throw 'locking the backup failed' }
    & python -m uv run python -m kb_api.ops.backup_vault prune $folder --keep-days $keepDays
    if ($LASTEXITCODE -ne 0) { throw 'removing old backups failed' }
  } finally { Pop-Location }

  $size = [Math]::Round((Get-Item -LiteralPath $sealed).Length / 1MB, 2)
  Write-Log "backup finished: $(Split-Path -Leaf $sealed) ($size MB)"
}
catch {
  Write-Log "backup FAILED: $($_.Exception.Message)"
  exit 1
}
finally {
  foreach ($name in 'PGPASSWORD', 'KB_BACKUP_PASSPHRASE') { Remove-Item "Env:$name" -ErrorAction SilentlyContinue }
  if ($work -and (Test-Path -LiteralPath $work)) { Remove-Item -LiteralPath $work -Recurse -Force }
}
