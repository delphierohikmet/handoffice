# -Dist: write somewhere else, for example while the app runs from dist\.
param([string]$Dist)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$DesktopDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoDir = Split-Path -Parent $DesktopDir
$DistRoot = if ($Dist) { $Dist } else { Join-Path $DesktopDir 'dist' }
$OutDir = Join-Path $DistRoot 'Handoffice-windows'
$CoreDir = Join-Path $OutDir 'core'
$ZipPath = Join-Path $DistRoot 'Handoffice-windows.zip'

# Keep the builder's folder names out of the program.
$env:CARGO_ENCODED_RUSTFLAGS = "--remap-path-prefix=$HOME=~", '-Clink-arg=/PDBALTPATH:%_PDB%' -join [char]0x1f
Push-Location $DesktopDir
try {
    cargo build --release
    if ($LASTEXITCODE -ne 0) {
        throw "cargo build --release failed with exit code $LASTEXITCODE"
    }
} finally {
    Remove-Item Env:CARGO_ENCODED_RUSTFLAGS
    Pop-Location
}

$ExeSource = Join-Path $DesktopDir 'target\release\handoffice-desktop.exe'
if (-not (Test-Path $ExeSource)) {
    throw "Expected binary not found at $ExeSource"
}

if (Test-Path $OutDir) { Remove-Item -Recurse -Force $OutDir }
if (Test-Path $ZipPath) { Remove-Item -Force $ZipPath }
New-Item -ItemType Directory -Force -Path $CoreDir | Out-Null

Copy-Item $ExeSource (Join-Path $OutDir 'handoffice-desktop.exe')

foreach ($item in @('bin', 'src', 'web', 'package.json', 'LICENSE')) {
    $src = Join-Path $RepoDir $item
    if (-not (Test-Path $src)) {
        throw "Missing core item: $src"
    }
    Copy-Item -Recurse -Force $src (Join-Path $CoreDir $item)
}

# A virus scanner may still hold the files that were just copied.
for ($try = 1; ; $try++) {
    try {
        Compress-Archive -Path $OutDir -DestinationPath $ZipPath -Force -ErrorAction Stop
        break
    } catch {
        if ($try -ge 5) { throw }
        Start-Sleep -Seconds 2
    }
}

$exeSize = (Get-Item (Join-Path $OutDir 'handoffice-desktop.exe')).Length
$zipSize = (Get-Item $ZipPath).Length
Write-Output ("Packaged: {0}" -f $OutDir)
Write-Output ("Archive:  {0} ({1:N2} MB)" -f $ZipPath, ($zipSize / 1MB))
Write-Output ("Binary:   {0:N2} MB" -f ($exeSize / 1MB))
