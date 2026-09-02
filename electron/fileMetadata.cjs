const { execFile } = require('child_process');
const fs = require('fs/promises');

function execFileAsync(file, args, env) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, env }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(stderr || error.message));
        return;
      }
      resolve(stdout);
    });
  });
}

async function restoreFileTimestamps(sourcePath, destinationPath) {
  const source = await fs.stat(sourcePath);
  await fs.utimes(destinationPath, source.atime, source.mtime);

  if (process.platform === 'win32') {
    const script = [
      '$item = Get-Item -LiteralPath $env:ARCHIVEMASTER_DESTINATION -Force',
      '$item.CreationTimeUtc = [DateTime]::FromFileTimeUtc([Int64]$env:ARCHIVEMASTER_FILETIME)',
    ].join('; ');
    await execFileAsync('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      script,
    ], {
      ...process.env,
      ARCHIVEMASTER_DESTINATION: destinationPath,
      ARCHIVEMASTER_FILETIME: String(Math.round(source.birthtimeMs * 10000) + 116444736000000000),
    });
    await fs.utimes(destinationPath, source.atime, source.mtime);
  }

  return source;
}

function timestampDifferenceMs(expected, actual) {
  return {
    atimeMs: Math.abs(expected.atimeMs - actual.atimeMs),
    mtimeMs: Math.abs(expected.mtimeMs - actual.mtimeMs),
    birthtimeMs: Math.abs(expected.birthtimeMs - actual.birthtimeMs),
  };
}

module.exports = { restoreFileTimestamps, timestampDifferenceMs };