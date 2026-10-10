/**
 * Adversarial Build Worker for Phase 5 Real Process Termination Tests.
 * Runs executeBuild in an isolated child process so it can be abruptly killed via SIGKILL / taskkill.
 */
const { executeBuild } = require('../../buildExecution.cjs');
const fs = require('fs');

async function run() {
  const configPath = process.argv[2];
  if (!configPath || !fs.existsSync(configPath)) {
    console.error('Config file missing:', configPath);
    process.exit(1);
  }

  const rawConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const { plan, outputPath, projectName, projectId, sourceFolders, destinations, options } = rawConfig;

  console.log('[WORKER_READY]');

  try {
    const result = await executeBuild({
      plan,
      outputPath,
      projectName,
      projectId,
      sourceFolders,
      destinations,
      onProgress: (p) => {
        console.log(`[PROGRESS] filesCopied=${p.filesCopied} disc=${p.currentDisc || ''} status=${p.status}`);
      },
      onLog: (l) => {
        console.log(`[LOG] type=${l.type} message=${l.message}`);
      },
      options: {
        ...options,
      },
    });

    console.log('[WORKER_RESULT]', JSON.stringify(result));
    process.exit(result.success ? 0 : 2);
  } catch (err) {
    console.error('[WORKER_ERROR]', err.message);
    process.exit(3);
  }
}

run();
