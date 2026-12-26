# Yishu World P1 piece 3: stop ONLY the organ bridge sidecar.
# The world backend is not touched: the world keeps running, she stays put.
$ErrorActionPreference = 'Continue'
$dir = 'D:\world-lab\sidecar'
Stop-ScheduledTask -TaskName 'yishu-world-sidecar' -ErrorAction SilentlyContinue
if (Test-Path "$dir\sidecar.pid") {
  $spid = (Get-Content "$dir\sidecar.pid" | Select-Object -First 1).Trim()
  if ($spid) {
    $proc = Get-CimInstance Win32_Process -Filter ("ProcessId = " + $spid) -ErrorAction SilentlyContinue
    if ($proc -and $proc.CommandLine -like '*world-sidecar*') {
      Stop-Process -Id $spid -Force
      Write-Output ("sidecar stopped, pid " + $spid)
    } else {
      Write-Output ("pid file stale or process mismatch, nothing stopped")
    }
  }
  Remove-Item "$dir\sidecar.pid" -Force -ErrorAction SilentlyContinue
} else {
  Write-Output 'no sidecar pid file, nothing stopped'
}
