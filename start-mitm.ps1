param(
    [ValidateSet('observe', 'attack')]
    [string]$Mode = 'observe',
    [string]$Mitmweb = 'mitmweb'
)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
if (!(Get-Command $Mitmweb -ErrorAction SilentlyContinue)) {
    throw 'mitmweb not found. Install mitmproxy and reopen PowerShell, or pass -Mitmweb with its full path.'
}
$env:LAB_ATTACK_ENABLED = if ($Mode -eq 'attack') { '1' } else { '0' }
$env:LAB_ATTACK_FROM = 'A'
if ($Mode -eq 'attack') {
    $address = & node .\server\show-address.mjs C
    if ($LASTEXITCODE -ne 0) { throw 'Cannot read C address. Start the nodes and prepare wallets first.' }
    $env:LAB_ATTACKER_ADDRESS = ($address -join '').Trim()
    Write-Host "Replacing recipient with C: $env:LAB_ATTACKER_ADDRESS"
}
New-Item -ItemType Directory -Path .\.local\captures -Force | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$capture = ".local/captures/$Mode-$stamp.mitm"
Write-Host 'Open the lab website at http://127.0.0.1:18080 (8000 bypasses the proxy).'
Write-Host "Capture: $capture"
& $Mitmweb --mode reverse:http://127.0.0.1:8000 --listen-host 127.0.0.1 --listen-port 18080 --web-host 127.0.0.1 --web-port 8081 -s .\attack.py -w $capture
exit $LASTEXITCODE
