async function finalizeBuild({ reconcile, buildReport, writeReport, removeState, onPhase, errors }) {
  onPhase?.('Reconciling');
  try {
    const reconciliationErrors = await reconcile();
    for (const error of reconciliationErrors || []) errors.push(error);
  } catch (error) {
    errors.push({ file: 'reconciliation', error: error instanceof Error ? error.message : 'Reconciliation failed' });
  }

  onPhase?.('Finalizing');
  try {
    await writeReport(buildReport(errors));
  } catch (error) {
    errors.push({ file: 'build-report.json', error: error instanceof Error ? error.message : 'Failed to write build report' });
    return { success: false, reportWritten: false };
  }

  if (errors.length > 0) return { success: false, reportWritten: true };

  await removeState();
  onPhase?.('Complete');
  return { success: true, reportWritten: true };
}

module.exports = { finalizeBuild };
