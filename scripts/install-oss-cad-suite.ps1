param([string]$Version=$env:OSS_CAD_SUITE_VERSION,[string]$Destination=$env:OSS_CAD_SUITE_DEST)
$ErrorActionPreference='Stop'; if(!$Version){$Version='latest'}; if(!$Destination){$Destination=Join-Path $PWD 'tools'}
if($Version -eq 'latest'){$Version=(Invoke-RestMethod 'https://api.github.com/repos/YosysHQ/oss-cad-suite-build/releases/latest').tag_name}
$stamp=$Version.Replace('-',''); $file="oss-cad-suite-windows-x64-$stamp.exe"; $url="https://github.com/YosysHQ/oss-cad-suite-build/releases/download/$Version/$file"
New-Item -ItemType Directory -Force $Destination|Out-Null; $installer=Join-Path $env:TEMP $file
Invoke-WebRequest $url -OutFile $installer; & $installer -o (Join-Path $Destination 'oss-cad-suite') -y
& (Join-Path $Destination 'oss-cad-suite\bin\yosys.exe') -V
Write-Host "Installed at $(Join-Path $Destination 'oss-cad-suite')"
