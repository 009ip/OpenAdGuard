# Builds SAB-Setup.exe: wraps Install.cmd + ext\ into a self-extracting EXE.
# The payload only copies the extension folder; Edge installs it via
# "Load unpacked" (Edge 158 no longer allows registry/CRX sideloading).
$ErrorActionPreference = 'Stop'

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$work = Join-Path $env:TEMP ('SABBuild-' + [guid]::NewGuid().ToString('N'))
$payload = Join-Path $work 'payload'
$zip = Join-Path $work 'payload.zip'
$out = Join-Path $here 'SAB-Setup.exe'

function Fail([string]$msg) {
    Write-Host ""
    Write-Host "ERROR: $msg" -ForegroundColor Red
    if (Test-Path $work) { Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue }
    exit 1
}

# ---- inputs ---------------------------------------------------------------
if (-not (Test-Path (Join-Path $here 'ext\manifest.json'))) { Fail 'ext\manifest.json is missing.' }
if (-not (Test-Path (Join-Path $here 'SFX.cs')))           { Fail 'SFX.cs is missing.' }

$csc = "$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $csc)) { $csc = "$env:SystemRoot\Microsoft.NET\Framework\v4.0.30319\csc.exe" }
if (-not (Test-Path $csc)) { Fail 'The .NET Framework C# compiler (csc.exe) was not found.' }

New-Item -ItemType Directory -Path $payload -Force | Out-Null

# ---- stage the payload ----------------------------------------------------
Copy-Item (Join-Path $here 'Install.cmd') $payload -Force
Copy-Item (Join-Path $here 'ext') (Join-Path $payload 'ext') -Recurse -Force

Add-Type -AssemblyName System.IO.Compression.FileSystem
if (Test-Path $zip) { Remove-Item $zip -Force }
[System.IO.Compression.ZipFile]::CreateFromDirectory(
    $payload, $zip, [System.IO.Compression.CompressionLevel]::Optimal, $false)

# ---- compile the self-extractor ------------------------------------------
Write-Host "Compiling SAB-Setup.exe ..."
& $csc /nologo /target:winexe /optimize+ "/out:$out" "/resource:$zip,payload.zip" `
    (Join-Path $here 'SFX.cs') `
    /r:System.dll /r:System.Windows.Forms.dll `
    /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll
if ($LASTEXITCODE -ne 0) { Fail "csc.exe failed (exit code $LASTEXITCODE)." }
if (-not (Test-Path $out)) { Fail 'SAB-Setup.exe was not produced.' }

Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue

Write-Host ""
Write-Host "Built: $out" -ForegroundColor Green
Write-Host ("Size:  {0:N0} bytes" -f (Get-Item $out).Length)
