$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$source = [IO.MemoryStream]::new()
$target = [IO.MemoryStream]::new()
try {
    [Console]::OpenStandardInput().CopyTo($source)
    $source.Position = 0
    $picture = [Drawing.Image]::FromStream($source, $false, $true)
    if ([long]$picture.Width * $picture.Height -gt 16000000) { throw 'Invalid size' }
    $bitmap = [Drawing.Bitmap]::new($picture.Width, $picture.Height)
    $graphics = [Drawing.Graphics]::FromImage($bitmap)
    $graphics.Clear([Drawing.Color]::White)
    $graphics.DrawImage($picture, 0, 0, $picture.Width, $picture.Height)
    $bitmap.Save($target, [Drawing.Imaging.ImageFormat]::Png)
    if ($target.Length -gt 8000000) { throw 'Image too large' }
    $target.WriteTo([Console]::OpenStandardOutput())
} catch { exit 1 }
finally {
    foreach ($object in @($graphics,$bitmap,$picture,$source,$target)) {
        if ($null -ne $object) { $object.Dispose() }
    }
}
