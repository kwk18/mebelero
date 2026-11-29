param([int]$Port = 8080)
$ErrorActionPreference = 'Stop'
Add-Type -Path @((Join-Path $PSScriptRoot 'Shop.cs'),(Join-Path $PSScriptRoot 'RevisionPdf.cs')) -ReferencedAssemblies 'System.Web.Extensions.dll','System.Drawing.dll'
[Mebelero.Shop]::Run($PSScriptRoot, $Port)
