from importlib.metadata import distributions

for dist in sorted(distributions(), key=lambda d: d.metadata["Name"].lower()):
    meta = dist.metadata
    named = meta.get("License-Expression") or " / ".join(
        c.split("::")[-1].strip() for c in meta.get_all("Classifier", []) if c.startswith("License")
    )
    print(f"{meta['Name']} {dist.version}: {named or (meta.get('License') or '?').splitlines()[0][:50]}")
