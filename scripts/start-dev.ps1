$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$npm = (Get-Command npm.cmd -ErrorAction Stop).Source

Start-Process -FilePath $npm -ArgumentList @('run', 'backend') -WorkingDirectory $root -WindowStyle Hidden
Start-Process -FilePath $npm -ArgumentList @('run', 'frontend') -WorkingDirectory $root -WindowStyle Hidden
Write-Output 'SemakBelian dev servers were started. Open http://localhost:5173.'
