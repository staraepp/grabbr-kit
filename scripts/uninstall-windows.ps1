param([switch]$All)
$ErrorActionPreference = 'Stop'
# Remove only GRABBR's registration, never the other native hosts.
foreach ($view in @([Microsoft.Win32.RegistryView]::Registry32, [Microsoft.Win32.RegistryView]::Registry64)) {
    $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::CurrentUser, $view)
    try { $base.DeleteSubKeyTree('Software\Google\Chrome\NativeMessagingHosts\fun.staraep.grabbr', $false) }
    finally { $base.Dispose() }
}
$grabbrDir = Join-Path $env:USERPROFILE '.grabbr'
if ($All) {
    Remove-Item -LiteralPath $grabbrDir -Recurse -Force -ErrorAction SilentlyContinue
} else {
    foreach ($name in @('host', 'venv')) {
        Remove-Item -LiteralPath (Join-Path $grabbrDir $name) -Recurse -Force -ErrorAction SilentlyContinue
    }
}
Write-Host 'Companion unregistered. Remove GRABBR from chrome://extensions. Downloads are kept.'
