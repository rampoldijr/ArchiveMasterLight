Add-Type -AssemblyName PresentationCore
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$input = [Console]::In
$output = [Console]::Out
while ($null -ne ($line = $input.ReadLine())) {
  try {
    $request = $line | ConvertFrom-Json
    if ($request.operation -eq 'thumbnail') {
      $quality = [Math]::Max(1, [Math]::Min(100, [int]$request.quality))
      $targetW = [int]$request.width
      $targetH = [int]$request.height
      $bitmap = $null
      $fsThumb = $null
      try {
        $fsThumb = New-Object System.IO.FileStream($request.path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::Read)
        $tmp = New-Object System.Windows.Media.Imaging.BitmapImage
        $tmp.BeginInit()
        $tmp.StreamSource = $fsThumb
        $tmp.DecodePixelWidth = $targetW
        $tmp.CacheOption = [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad
        $tmp.CreateOptions = [System.Windows.Media.Imaging.BitmapCreateOptions]::IgnoreColorProfile
        $tmp.EndInit()
        if ($tmp.CanFreeze) { $tmp.Freeze() }
        $bitmap = $tmp
      } catch {
        $bitmap = $null
      } finally {
        if ($null -ne $fsThumb) { $fsThumb.Dispose() }
      }
      if ($null -eq $bitmap) {
        $fs = $null
        try {
          $fs = [System.IO.File]::OpenRead($request.path)
          $decoder = [System.Windows.Media.Imaging.BitmapDecoder]::Create(
            $fs,
            [System.Windows.Media.Imaging.BitmapCreateOptions]::PreservePixelFormat,
            [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad
          )
          $frame = $decoder.Frames[0]
          $scale = [Math]::Min([double]$targetW / $frame.PixelWidth, [double]$targetH / $frame.PixelHeight)
          if ($scale -gt 1) { $scale = 1 }
          $transform = New-Object System.Windows.Media.ScaleTransform($scale, $scale)
          $bitmap = New-Object System.Windows.Media.Imaging.TransformedBitmap($frame, $transform)
          if ($bitmap.CanFreeze) { $bitmap.Freeze() }
        } finally {
          if ($null -ne $fs) { $fs.Dispose() }
        }
      }
      $stream = New-Object System.IO.MemoryStream
      $encoder = New-Object System.Windows.Media.Imaging.JpegBitmapEncoder
      $encoder.QualityLevel = $quality
      $encoder.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($bitmap))
      try { $encoder.Save($stream); $jpegBytes = $stream.ToArray() } finally { $stream.Dispose() }
      $response = [ordered]@{ ok = $true; id = $request.id; jpeg = [Convert]::ToBase64String($jpegBytes) }
      $output.WriteLine(($response | ConvertTo-Json -Compress))
      $output.Flush()
      continue
    }
    $fs2 = $null
    try {
      $fs2 = [System.IO.File]::OpenRead($request.path)
      $decoder = [System.Windows.Media.Imaging.BitmapDecoder]::Create(
        $fs2,
        [System.Windows.Media.Imaging.BitmapCreateOptions]::PreservePixelFormat,
        [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad
      )
      $frame = $decoder.Frames[0]
      $width = [int]$request.width
      $height = [int]$request.height
      $scaleX = [double]$width / $frame.PixelWidth
      $scaleY = [double]$height / $frame.PixelHeight
      $transform = New-Object System.Windows.Media.ScaleTransform($scaleX, $scaleY)
      $bitmap = New-Object System.Windows.Media.Imaging.TransformedBitmap($frame, $transform)
      $gray = New-Object System.Windows.Media.Imaging.FormatConvertedBitmap
      $gray.BeginInit()
      $gray.Source = $bitmap
      $gray.DestinationFormat = [System.Windows.Media.PixelFormats]::Gray8
      $gray.EndInit()
      $stride = $gray.PixelWidth
      $pixels = New-Object byte[] ($stride * $gray.PixelHeight)
      $gray.CopyPixels($pixels, $stride, 0)
      $response = [ordered]@{ ok = $true; id = $request.id; width = $gray.PixelWidth; height = $gray.PixelHeight; origWidth = $frame.PixelWidth; origHeight = $frame.PixelHeight; pixels = [Convert]::ToBase64String($pixels) }
    } finally {
      if ($null -ne $fs2) { $fs2.Dispose() }
    }
  } catch {
    $response = [ordered]@{ ok = $false; id = $request.id; error = $_.Exception.Message }
  }
  $output.WriteLine(($response | ConvertTo-Json -Compress))
  $output.Flush()
}
