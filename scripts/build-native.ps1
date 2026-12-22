$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$source = Join-Path $root 'native\DoubaoUi.cs'
$outDir = Join-Path $root 'bin'
$out = Join-Path $outDir 'DoubaoUi.exe'
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$wpf = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\WPF'
$ext = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
& $csc /nologo /target:exe /optimize+ /platform:x64 /out:$out `
  /r:"$wpf\UIAutomationClient.dll" /r:"$wpf\UIAutomationTypes.dll" /r:"$wpf\WindowsBase.dll" `
  /r:"$ext\System.Windows.Forms.dll" /r:"$ext\System.Web.Extensions.dll" /r:"$ext\System.Drawing.dll" `
  "$source"
if ($LASTEXITCODE -ne 0) { throw "csc failed with exit code $LASTEXITCODE" }
Get-Item $out | Select-Object FullName,Length,LastWriteTime
