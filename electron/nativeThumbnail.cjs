const { execFile } = require('child_process');

function createWindowsNativeThumbnail(sourcePath, destinationPath, width = 320, height = 240) {
  const script = [
    'Add-Type -AssemblyName PresentationCore',
    '$decoder = [System.Windows.Media.Imaging.BitmapDecoder]::Create([Uri]$env:ARCHIVEMASTER_THUMB_SOURCE, [System.Windows.Media.Imaging.BitmapCreateOptions]::PreservePixelFormat, [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad)',
    '$frame = $decoder.Frames[0]',
    '$scale = [Math]::Min([double]$env:ARCHIVEMASTER_THUMB_WIDTH / $frame.PixelWidth, [double]$env:ARCHIVEMASTER_THUMB_HEIGHT / $frame.PixelHeight)',
    'if ($scale -gt 1) { $scale = 1 }',
    '$transform = New-Object System.Windows.Media.ScaleTransform($scale, $scale)',
    '$bitmap = New-Object System.Windows.Media.Imaging.TransformedBitmap($frame, $transform)',
    '$encoder = New-Object System.Windows.Media.Imaging.JpegBitmapEncoder',
    '$encoder.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($bitmap))',
    '$stream = [System.IO.File]::Open($env:ARCHIVEMASTER_THUMB_DESTINATION, [System.IO.FileMode]::Create)',
    'try { $encoder.Save($stream) } finally { $stream.Dispose() }',
  ].join('; ');

  return new Promise((resolve, reject) => {
    execFile('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      script,
    ], {
      windowsHide: true,
      env: {
        ...process.env,
        ARCHIVEMASTER_THUMB_SOURCE: sourcePath,
        ARCHIVEMASTER_THUMB_DESTINATION: destinationPath,
        ARCHIVEMASTER_THUMB_WIDTH: String(width),
        ARCHIVEMASTER_THUMB_HEIGHT: String(height),
      },
    }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(stderr || stdout || error.message));
        return;
      }
      resolve();
    });
  });
}

module.exports = { createWindowsNativeThumbnail };