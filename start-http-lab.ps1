param(
    [ValidateSet('protected', 'vulnerable')]
    [string]$Mode = 'protected'
)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$env:LAB_SEND_MODE = $Mode
$env:LAB_HOST = '127.0.0.1'
$env:LAB_PORT = '8000'
$env:LAB_ORIGINS = 'http://127.0.0.1:18080'
Write-Host "HTTP lab mode: $Mode"
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\dashboard.ps1 Start -BindAddress 127.0.0.1
exit $LASTEXITCODE
