param([string]$Mitmweb = 'mitmweb')
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
if (!(Get-Command $Mitmweb -ErrorAction SilentlyContinue)) { throw 'mitmweb not found. Reopen PowerShell or pass -Mitmweb with its full path.' }
$cert = Join-Path $PSScriptRoot '.local\tls\server-cert.pem'
if (!(Test-Path $cert)) { throw 'Run setup-https.ps1 first.' }
$address = & node .\server\show-address.mjs C
if ($LASTEXITCODE -ne 0) { throw 'Prepare the regtest wallets before starting the proxy.' }
$env:LAB3_ATTACKER_ADDRESS = ($address -join '').Trim()
$env:LAB_PORT = '8000'
$env:LAB_TLS_PORT = '8443'
$conf = Join-Path $PSScriptRoot '.local\mitm-lab3'
New-Item -ItemType Directory -Force -Path $conf | Out-Null
Write-Host 'Lab 3 regular proxy: 127.0.0.1:18080. Do not install its CA certificate.'
Write-Host 'Open the dashboard directly at http://127.0.0.1:8000 and use HTTP/HTTPS comparison.'
Write-Host "Probe recipient changes to C: $env:LAB3_ATTACKER_ADDRESS"
& $Mitmweb --mode regular --listen-host 127.0.0.1 --listen-port 18080 --web-host 127.0.0.1 --web-port 8081 --set ssl_insecure=false --set "confdir=$conf" --set "ssl_verify_upstream_trusted_ca=$cert" -s .\transport-attack.py
exit $LASTEXITCODE
