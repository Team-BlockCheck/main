param([string]$OpenSSL = '', [switch]$Force)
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
if (!$Force -and (Test-Path -LiteralPath $cert) -and (Test-Path -LiteralPath $key)) {
    & $OpenSSL x509 -in $cert -noout -checkend 0 | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'The local certificate is expired or invalid. Run setup-https.ps1 -Force, then restart the server and proxy.' }
    Write-Host 'Existing local certificate preserved.'
    exit 0
}
if (!$Force -and ((Test-Path -LiteralPath $cert) -or (Test-Path -LiteralPath $key))) { throw 'Incomplete TLS files. Check .local/tls, then run setup-https.ps1 -Force to replace the pair.' }
$temporary = [Guid]::NewGuid().ToString('N')
$temporaryCert = Join-Path $directory "$temporary-cert.pem"
$temporaryKey = Join-Path $directory "$temporary-key.pem"
$saved = $ErrorActionPreference
try {
    $ErrorActionPreference = 'Continue'
    & $OpenSSL req -x509 -newkey rsa:2048 -nodes -days 14 -subj '/CN=localhost' -addext 'subjectAltName=DNS:localhost,IP:127.0.0.1' -addext 'extendedKeyUsage=serverAuth' -keyout $temporaryKey -out $temporaryCert
    $result = $LASTEXITCODE
    $ErrorActionPreference = $saved
    if ($result -ne 0) { throw 'Certificate generation failed; existing TLS files were preserved.' }
    Move-Item -LiteralPath $temporaryKey -Destination $key -Force
    Move-Item -LiteralPath $temporaryCert -Destination $cert -Force
} finally {
    $ErrorActionPreference = $saved
    Remove-Item -LiteralPath $temporaryCert, $temporaryKey -Force -ErrorAction SilentlyContinue
}
Write-Host 'Created local TLS certificate (14 days). No OS trust store or browser settings were changed.'
Write-Host "Certificate: $cert"
