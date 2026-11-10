param([ValidateRange(1024,65535)][int]$PortA = 19743)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$files = @('.\lab.ps1', '.\server\bitcoin.mjs')
if (Test-Path '.\lab-data\A\bitcoin.conf') { $files += '.\lab-data\A\bitcoin.conf' }
foreach ($file in $files) {
    $path = (Resolve-Path $file).Path
    $text = [System.IO.File]::ReadAllText($path)
    if ($file -eq '.\lab.ps1') {
        $pattern = "(?m)(Name = 'A'; Rpc = )\d+"
    } elseif ($file -eq '.\server\bitcoin.mjs') {
        # Do not alter the LAB_TEST_DATA ports in the first branch.
        $pattern = '(?m)(^export const ports = [^\r\n]* : \{ A: )\d+'
    } else {
        $pattern = '(?m)(^rpcport=)\d+'
    }
    if (![regex]::IsMatch($text, $pattern)) { throw "A RPC setting not found: $file" }
    Copy-Item $path "$path.before-port-fix" -Force
    $updated = [regex]::Replace($text, $pattern, { param($m) $m.Groups[1].Value + [string]$PortA })
    [System.IO.File]::WriteAllText($path, $updated, [System.Text.UTF8Encoding]::new($false))
}
Write-Host "A RPC port configured to $PortA. Start or restart your lab nodes before continuing."
