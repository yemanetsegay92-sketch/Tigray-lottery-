$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition 'using System.Runtime.InteropServices; public class DeskClipboard { [DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber(); }'
function Send-DeskEvent($item) {
  [Console]::WriteLine(($item | ConvertTo-Json -Compress))
  [Console]::Out.Flush()
}
$last = [DeskClipboard]::GetClipboardSequenceNumber()
$until = [DateTime]::UtcNow.AddSeconds(60)
$picture = $false
$details = $false
Send-DeskEvent @{kind='ready'}
while ([DateTime]::UtcNow -lt $until) {
  Start-Sleep -Milliseconds 180
  $seq = [DeskClipboard]::GetClipboardSequenceNumber()
  if ($seq -eq $last) {continue}
  try {
    $event = $null
    if ([Windows.Forms.Clipboard]::ContainsImage()) {
      $img = [Windows.Forms.Clipboard]::GetImage()
      $mem = [IO.MemoryStream]::new()
      try {
        if ($img.Width * $img.Height -gt 16000000) {throw 'Size'}
        $img.Save($mem,[Drawing.Imaging.ImageFormat]::Png)
        if ($mem.Length -gt 8000000) {throw 'Size'}
        $event = @{kind='image';value=[Convert]::ToBase64String($mem.ToArray())}
        $picture = $true
      } finally { $mem.Dispose(); if ($img) {$img.Dispose()} }
    } elseif ([Windows.Forms.Clipboard]::ContainsText()) {
      $value = [Windows.Forms.Clipboard]::GetText().Trim()
      if ($value.Length -le 140 -and $value -match "^[\p{L}\p{M} .’'\-\s]+\s+(?:0|\+251)[79]\d{8}$") {
        $event = @{kind='details';value=$value}
        $details = $true
      }
    }
    if ([DeskClipboard]::GetClipboardSequenceNumber() -ne $seq) {break}
    $last = $seq
    if ($event) {Send-DeskEvent $event}
    if ($picture -and $details) {break}
  } catch {Send-DeskEvent @{kind='error'};break}
}
