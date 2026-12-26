# Yishu World P1 piece 3: start the organ bridge sidecar (independent process).
# The bridge only translates + relays between core and the world backend.
$ErrorActionPreference = 'Stop'
$root = 'D:\world-lab'
$dir = "$root\sidecar"
$node = "$root\node\node.exe"
$script = "$dir\world-sidecar.js"
if (Test-Path "$dir\sidecar.pid") {
  $old = (Get-Content "$dir\sidecar.pid" | Select-Object -First 1).Trim()
  if ($old) {
    $proc = Get-Process -Id $old -ErrorAction SilentlyContinue
    if ($proc) {
      Write-Output ("sidecar already running, pid " + $old)
      return
    }
  }
}
$p = Start-Process -FilePath $node -ArgumentList @($script) -WorkingDirectory $dir `
  -WindowStyle Hidden -PassThru `
  -RedirectStandardOutput "$dir\sidecar.out.log" `
  -RedirectStandardError "$dir\sidecar.err.log"
$p.Id | Out-File "$dir\sidecar.pid" -Encoding ascii
Write-Output ("sidecar started, pid " + $p.Id)
