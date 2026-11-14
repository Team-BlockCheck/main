$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
if (!(Test-Path '.local\tls\server-cert.pem') -or !(Test-Path '.local\tls\server-key.pem')) { throw 'Run setup-https.ps1 first.' }
$oldTls = $env:LAB_TLS
$env:LAB_TLS = '1'
$env:LAB_TLS_PORT = '8443'
$env:LAB3_PROXY_PORT = '18080'
$env:LAB_PORT = '8000'
$env:LAB_SEND_MODE = 'protected'
$env:LAB_ORIGINS = 'http://127.0.0.1:18080'
try { & powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\dashboard.ps1 Start -BindAddress 127.0.0.1 }
finally { $env:LAB_TLS = $oldTls }
if ($LASTEXITCODE -ne 0) { throw 'Transport lab server failed.' }
