param([switch]$NoModels, [switch]$NoBuild)
$ErrorActionPreference = 'Stop'
if (-not [Environment]::Is64BitOperatingSystem -or $env:PROCESSOR_ARCHITECTURE -ne 'AMD64') {
    throw 'GRABBR Windows setup currently requires Windows 10/11 x64.'
}
function Refresh-Path {
    $env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')
    $env:Path += ';' + "$env:LOCALAPPDATA\Microsoft\WinGet\Links"
    # WinGet portable packages may not have populated the current process PATH yet.
    $packages = "$env:LOCALAPPDATA\Microsoft\WinGet\Packages"
    if (Test-Path $packages) {
        Get-ChildItem $packages -Filter *.exe -Recurse | Where-Object { $_.Name -in @('ffmpeg.exe','ffprobe.exe','deno.exe') } | ForEach-Object { $env:Path += ';' + $_.DirectoryName }
    }
}
function Require-Tool($Command, $Package) {
    if (-not (Get-Command $Command -ErrorAction SilentlyContinue)) {
        if (-not (Get-Command winget -ErrorAction SilentlyContinue)) { throw 'Install App Installer from the Microsoft Store (for WinGet), then rerun install.cmd.' }
        & winget install --id $Package --exact --accept-package-agreements --accept-source-agreements
        if ($LASTEXITCODE -ne 0) { throw "Installation of $Package failed." }
        Refresh-Path
    }
    if (-not (Get-Command $Command -ErrorAction SilentlyContinue)) { throw "$Command is missing. Open a new terminal and run install.cmd again." }
}
Refresh-Path
Require-Tool node.exe OpenJS.NodeJS.LTS
$nodeVersion = (& node.exe --version).Trim().TrimStart('v')
if (([version]$nodeVersion).Major -lt 20) { throw 'Update Node.js to version 20 or newer, then rerun install.cmd.' }
Require-Tool py.exe Python.Python.3.12
& py.exe -3.12 -c 'import sys; assert sys.maxsize > 2**32' 2>$null
if ($LASTEXITCODE -ne 0) {
    & winget install --id Python.Python.3.12 --exact --accept-package-agreements --accept-source-agreements
    if ($LASTEXITCODE -ne 0) { throw 'Python 3.12 x64 installation failed.' }
    Refresh-Path
}
Require-Tool ffmpeg.exe Gyan.FFmpeg
Require-Tool deno.exe DenoLand.Deno
& py.exe -3.12 -c 'import sys; assert sys.maxsize > 2**32'
if ($LASTEXITCODE -ne 0) { throw 'Install Python 3.12 x64 from python.org, then run setup again.' }
$setupArgs = @((Join-Path $PSScriptRoot 'setup_windows.py'))
if ($NoModels) { $setupArgs += '--no-models' }
if ($NoBuild) { $setupArgs += '--no-build' }
& py.exe -3.12 @setupArgs
if ($LASTEXITCODE -ne 0) { throw 'GRABBR setup failed.' }
