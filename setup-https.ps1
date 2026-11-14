param([string]$OpenSSL = '')
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
if (!$OpenSSL) {
    $command = Get-Command openssl -ErrorAction SilentlyContinue
    if ($command) { $OpenSSL = $command.Source }
    else {
        foreach ($candidate in @("$env:ProgramFiles\Git\usr\bin\openssl.exe", "$env:ProgramFiles\Git\mingw64\bin\openssl.exe", "$env:LOCALAPPDATA\Programs\Git\usr\bin\openssl.exe", "$env:LOCALAPPDATA\Programs\Git\mingw64\bin\openssl.exe")) {
            if (Test-Path -LiteralPath $candidate) { $OpenSSL = $candidate; break }
        }
    }
}
if (!$OpenSSL -or !(Test-Path -LiteralPath $OpenSSL)) { throw 'OpenSSL not found. Pass -OpenSSL with the actual Git for Windows openssl.exe path.' }
$directory = Join-Path $PSScriptRoot '.local\tls'
New-Item -ItemType Directory -Force -Path $directory | Out-Null
$cert = Join-Path $directory 'server-cert.pem'
$key = Join-Path $directory 'server-key.pem'
if ((Test-Path $cert) -and (Test-Path $key)) { Write-Host 'Existing local certificate preserved.'; exit 0 }
if ((Test-Path $cert) -or (Test-Path $key)) { throw 'Incomplete TLS files. Preserve them and check .local/tls before regenerating.' }
$saved = $ErrorActionPreference
try {
    $ErrorActionPreference = 'Continue'
    & $OpenSSL req -x509 -newkey rsa:2048 -nodes -days 14 -subj '/CN=localhost' -addext 'subjectAltName=DNS:localhost,IP:127.0.0.1' -addext 'extendedKeyUsage=serverAuth' -keyout $key -out $cert
    $result = $LASTEXITCODE
} finally { $ErrorActionPreference = $saved }
if ($result -ne 0) { throw 'Certificate generation failed.' }
Write-Host 'Created local TLS certificate (14 days). No OS trust store or browser settings were changed.'
Write-Host "Certificate: $cert"
