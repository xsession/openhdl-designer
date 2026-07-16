$root=$env:OSS_CAD_SUITE_ROOT; if(!$root){$root=Join-Path (Split-Path $PSScriptRoot -Parent) 'tools\oss-cad-suite'}
if(!(Test-Path "$root\environment.ps1")){throw "OSS CAD Suite not found at $root"}
$env:OSS_CAD_SUITE_ROOT=$root; . "$root\environment.ps1"
