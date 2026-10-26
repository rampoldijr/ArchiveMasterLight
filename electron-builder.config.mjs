// electron-builder configuration (ESM). afterPack prunes test artifacts from app.asar.
import path from 'node:path';
import fs from 'node:fs';
import fsp from 'node:fs/promises';

export default {
  appId: 'com.archivemaster.light',
  productName: 'ArchiveMaster Light',
  copyright: 'Copyright © 2026 ArchiveMaster',
  directories: { output: 'release' },
  files: [
    'dist/**/*',
    'electron/**/*',
    'assets/branding/**/*',
    'build/icon.ico',
    '!**/__tests/**',
    'package.json',
  ],
  win: {
    icon: 'assets/branding/app-icon-ultra-quality.ico',
    legalTrademarks: 'ArchiveMaster Light',
    requestedExecutionLevel: 'asInvoker',
    target: [{ target: 'nsis', arch: ['x64', 'arm64'] }],
    artifactName: '${productName}-${version}-Setup-${arch}.${ext}',
  },
  extraResources: [
    { from: 'build/icon.ico', to: 'icon.ico' },
  ],
  nsis: {
    oneClick: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    include: 'build/installer.nsh',
    artifactName: '${productName}-${version}-Setup-${arch}.${ext}',
  },
  async afterPack(context) {
    const asarPath = path.join(context.appOutDir, 'resources', 'app.asar');
    if (!fs.existsSync(asarPath)) return;
    const asar = (await import('@electron/asar')).default ?? (await import('@electron/asar'));
    const tmp = asarPath + '.prune-tmp';
    await fsp.rm(tmp, { recursive: true, force: true });
    await asar.extractAll(asarPath, tmp);
    const testsDir = path.join(tmp, 'electron', '__tests__');
    let removed = false;
    if (fs.existsSync(testsDir)) {
      await fsp.rm(testsDir, { recursive: true, force: true });
      removed = true;
    }
    const walk = async (dir) => {
      for (const e of await fsp.readdir(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) await walk(p);
        else if (p.endsWith('.node')) await fsp.rm(p, { force: true });
      }
    };
    await walk(tmp);
    await fsp.rm(asarPath, { force: true });
    await asar.createPackage(tmp, asarPath);
    await fsp.rm(tmp, { recursive: true, force: true });
    console.log(`[afterPack] app.asar pruned (tests removed: ${removed})`);
  },
};
