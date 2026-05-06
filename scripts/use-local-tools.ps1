$root = Split-Path -Parent $PSScriptRoot
$toolPaths = @(
    (Join-Path $root 'tools\git\cmd'),
    (Join-Path $root 'tools\git\bin'),
    (Join-Path $root 'tools\nodejs'),
    (Join-Path $root 'tools\python313'),
    (Join-Path $root 'tools\python313\Scripts')
)

$existing = $env:Path -split ';' | Where-Object { $_ }
foreach ($toolPath in $toolPaths) {
    if ((Test-Path $toolPath) -and ($existing -notcontains $toolPath)) {
        $env:Path = "$toolPath;$env:Path"
    }
}
