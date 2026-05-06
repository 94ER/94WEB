Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$downloads = Join-Path $root 'downloads'
$tools = Join-Path $root 'tools'
New-Item -ItemType Directory -Force -Path $downloads, $tools | Out-Null

$gitUrl = 'https://github.com/git-for-windows/git/releases/download/v2.54.0.windows.1/Git-2.54.0-64-bit.exe'
$nodeUrl = 'https://nodejs.org/dist/v24.11.0/node-v24.11.0-x64.msi'
$pythonUrl = 'https://www.python.org/ftp/python/3.13.13/python-3.13.13-amd64.exe'

$gitExe = Join-Path $downloads 'Git-2.54.0-64-bit.exe'
$nodeMsi = Join-Path $downloads 'node-v24.11.0-x64.msi'
$pythonExe = Join-Path $downloads 'python-3.13.13-amd64.exe'

Write-Host 'Downloading Git...'
Invoke-WebRequest -Uri $gitUrl -OutFile $gitExe -UseBasicParsing
Write-Host 'Downloading Node.js...'
Invoke-WebRequest -Uri $nodeUrl -OutFile $nodeMsi -UseBasicParsing
Write-Host 'Downloading Python...'
Invoke-WebRequest -Uri $pythonUrl -OutFile $pythonExe -UseBasicParsing

$gitDir = Join-Path $tools 'git'
$nodeDir = Join-Path $tools 'nodejs'
$pythonDir = Join-Path $tools 'python313'
New-Item -ItemType Directory -Force -Path $gitDir, $nodeDir, $pythonDir | Out-Null

Write-Host 'Installing Git...'
$gitArgs = @('/VERYSILENT', '/NORESTART', '/NOCANCEL', '/SP-', '/CLOSEAPPLICATIONS', '/RESTARTAPPLICATIONS', "/DIR=$gitDir")
$gitProcess = Start-Process -FilePath $gitExe -ArgumentList $gitArgs -Wait -PassThru
if ($gitProcess.ExitCode -ne 0) {
    throw "Git installer failed with exit code $($gitProcess.ExitCode)"
}

Write-Host 'Installing Node.js...'
$nodeArgs = @('/i', $nodeMsi, '/qn', "INSTALLDIR=$nodeDir")
$nodeProcess = Start-Process -FilePath 'msiexec.exe' -ArgumentList $nodeArgs -Wait -PassThru
if ($nodeProcess.ExitCode -ne 0) {
    throw "Node installer failed with exit code $($nodeProcess.ExitCode)"
}

Write-Host 'Installing Python...'
$pythonArgs = @('/quiet', 'InstallAllUsers=0', 'PrependPath=0', 'Include_pip=1', 'Include_launcher=1', 'Shortcuts=0', 'SimpleInstall=1', "TargetDir=$pythonDir")
$pythonProcess = Start-Process -FilePath $pythonExe -ArgumentList $pythonArgs -Wait -PassThru
if ($pythonProcess.ExitCode -ne 0) {
    throw "Python installer failed with exit code $($pythonProcess.ExitCode)"
}

Write-Host 'Runtime installation complete.'
