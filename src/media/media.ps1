# Now-playing helper for Desktop Docks. Long-lived: prints one JSON object per line when
# something changes, and reads commands ("toggle", "next", "prev") from stdin. It exits
# when stdin closes. Uses the Windows media session (SMTC), so it works with Spotify and
# any other player that reports to Windows.
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]

$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
  $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]

function Await($op, [type]$type) {
  $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op))
  $null = $t.Wait(3000)
  if ($t.IsCompleted) { $t.Result }
}

$Mgr = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) `
  ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])

function Get-Session {
  foreach ($s in $Mgr.GetSessions()) { if ($s.SourceAppUserModelId -match 'spotify') { return $s } }
  return $Mgr.GetCurrentSession()
}

function Emit($obj) {
  [Console]::Out.WriteLine(($obj | ConvertTo-Json -Compress -Depth 3))
  [Console]::Out.Flush()
}

function Get-Art($props) {
  try {
    if (-not $props.Thumbnail) { return '' }
    $stream = Await ($props.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
    $net = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($stream)
    $ms = New-Object System.IO.MemoryStream
    $net.CopyTo($ms)
    $mime = if ($stream.ContentType) { $stream.ContentType } else { 'image/jpeg' }
    return "data:$mime;base64," + [Convert]::ToBase64String($ms.ToArray())
  } catch { return '' }
}

# [Console]::In.ReadLineAsync() blocks in Windows PowerShell; a StreamReader is truly async.
$stdin = New-Object System.IO.StreamReader([Console]::OpenStandardInput())
$cmdTask = $stdin.ReadLineAsync()
$lastTrack = $null
$lastStatus = $null
$lastApp = $null
$lastEmit = [datetime]::MinValue
$lastPoll = [datetime]::MinValue
$wasNone = $false

while ($true) {
  $force = $false
  if ($cmdTask.IsCompleted) {
    $cmd = $cmdTask.Result
    if ($null -eq $cmd) { break }                 # parent closed stdin: exit
    $cmdTask = $stdin.ReadLineAsync()
    $s = Get-Session
    if ($s) {
      switch ($cmd.Trim()) {
        'toggle' { $null = Await ($s.TryTogglePlayPauseAsync()) ([bool]) }
        'next'   { $null = Await ($s.TrySkipNextAsync()) ([bool]) }
        'prev'   { $null = Await ($s.TrySkipPreviousAsync()) ([bool]) }
      }
    }
    $force = $true
    Start-Sleep -Milliseconds 250                 # let the player apply the command
  }

  $now = [datetime]::UtcNow
  # Poll every 1.5 s (or right after a command); sleeping in between keeps CPU near zero.
  if ($force -or ($now - $lastPoll).TotalSeconds -ge 1.5) {
    $lastPoll = $now
    $s = Get-Session
    if (-not $s) {
      if (-not $wasNone) { Emit @{ available = $false }; $wasNone = $true; $lastTrack = $null; $lastStatus = $null }
    } else {
      $wasNone = $false
      $props = Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
      $info = $s.GetPlaybackInfo()
      $tl = $s.GetTimelineProperties()
      $status = $info.PlaybackStatus.ToString()
      $playing = ($status -eq 'Playing')
      $track = "$($props.Title)|$($props.Artist)|$($props.AlbumTitle)"

      $pos = $tl.Position.TotalSeconds
      if ($playing) { $pos += ([DateTimeOffset]::Now - $tl.LastUpdatedTime).TotalSeconds }
      $dur = $tl.EndTime.TotalSeconds - $tl.StartTime.TotalSeconds

      $changed = ($track -ne $lastTrack) -or ($status -ne $lastStatus)
      # Re-sync the position every 10 s; the UI animates the bar itself in between.
      if ($changed -or $force -or ($now - $lastEmit).TotalSeconds -ge 10) {
        $obj = [ordered]@{
          available = $true
          title     = [string]$props.Title
          artist    = [string]$props.Artist
          album     = [string]$props.AlbumTitle
          playing   = $playing
          position  = [math]::Round([math]::Max($pos, 0), 1)
          duration  = [math]::Round([math]::Max($dur, 0), 1)
          app       = [string]$s.SourceAppUserModelId
        }
        if ($track -ne $lastTrack) { $obj['art'] = Get-Art $props }   # artwork only on track change
        Emit $obj
        $lastTrack = $track
        $lastStatus = $status
        $lastEmit = $now
      }
    }
  }
  Start-Sleep -Milliseconds 250
}
