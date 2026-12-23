# Test-only fixed WebView2 package for the 0.2.19 Windows x64 candidate.
# Microsoft catalog: https://developer.microsoft.com/microsoft-edge/api/webview2
# https://v2.tauri.app/distribute/windows-installer/#fixed-version
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$version = '159.0.4402.78'
$name = 'Microsoft.WebView2.FixedVersionRuntime.159.0.4402.78.x64'
$uri = 'https://msedge.sf.dl.delivery.mp.microsoft.com/filestreamingservice/files/bedba21e-005c-4139-81c2-3d01146d4940/Microsoft.WebView2.FixedVersionRuntime.159.0.4402.78.x64.cab'
if ($env:PROCESSOR_ARCHITECTURE -ne 'AMD64') { throw 'The fixed runtime candidate requires x64 Windows.' }
$root = Split-Path -Parent $PSScriptRoot
$core = Join-Path $root 'src-tauri'
$runtime = Join-Path $core $name
if (Test-Path -LiteralPath $runtime) { throw "Refusing to reuse a runtime directory: $runtime" }
$cab = Join-Path ([System.IO.Path]::GetTempPath()) ($name + '-' + [guid]::NewGuid().ToString() + '.cab')
try {
    Invoke-WebRequest -UseBasicParsing -Uri $uri -OutFile $cab
    if ((Get-Item -LiteralPath $cab).Length -lt 100MB) { throw 'Incomplete WebView2 CAB.' }
    $cabHash = (Get-FileHash -LiteralPath $cab -Algorithm SHA256).Hash
    Write-Host "Microsoft fixed WebView2 CAB SHA256: $cabHash"
    & "$env:SystemRoot\System32\expand.exe" $cab '-F:*' $core
    if ($LASTEXITCODE -ne 0) { throw "expand.exe failed: $LASTEXITCODE" }
    $webview = Join-Path $runtime 'msedgewebview2.exe'
    if (-not (Test-Path -LiteralPath $webview -PathType Leaf)) { throw 'WebView2 executable missing at expected fixed-runtime path.' }
    $info = (Get-Item -LiteralPath $webview).VersionInfo
    if ($info.ProductVersion -notlike "$version*") { throw "Unexpected WebView2 product version: $($info.ProductVersion)" }
    $sig = Get-AuthenticodeSignature -FilePath $webview
    if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch 'CN=Microsoft (Corporation|Windows)') {
        throw "Microsoft WebView2 Authenticode verification failed: $($sig.Status)"
    }
    foreach ($dll in @('msedge.dll', 'msedge_elf.dll')) {
        $item = Join-Path $runtime $dll
        if (-not (Test-Path -LiteralPath $item -PathType Leaf)) { throw "Required WebView2 binary missing: $dll" }
        $binarySignature = Get-AuthenticodeSignature -FilePath $item
        if ($binarySignature.Status -ne 'Valid' -or $binarySignature.SignerCertificate.Subject -notmatch 'CN=Microsoft (Corporation|Windows)') {
            throw "Microsoft Authenticode verification failed for ${dll}: $($binarySignature.Status)"
        }
    }
    $release = Join-Path $root 'release'
    New-Item -ItemType Directory -Path $release -Force | Out-Null
    @{ variant = 'test-fixed-webview2'; novo = '0.2.19'; webview2 = $version; architecture = 'x64'; source = $uri; cabSha256 = $cabHash; runtimeExeSha256 = (Get-FileHash -LiteralPath $webview -Algorithm SHA256).Hash; publisher = $sig.SignerCertificate.Subject; fixedRuntime = $true; updateBehavior = 'Runtime updates require a new app build; test variant only.' } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $release 'fixed-webview2-manifest.json') -Encoding utf8
    Write-Host "Verified Microsoft WebView2 fixed runtime $version x64"
} finally {
    if (Test-Path -LiteralPath $cab) { Remove-Item -LiteralPath $cab -ErrorAction SilentlyContinue }
}
