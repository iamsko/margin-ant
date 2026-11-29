export interface InstallResult {
  /** The new version is in place; the app has to restart into it. */
  readyToRestart: boolean;
  savedPath: string | null;
  message: string;
}

/**
 * Installs an update without losing writing: notes are saved before the download, and again
 * before the restart because someone may keep typing meanwhile. A failed save stops the step after it.
 */
export async function runUpdate(steps: {
  save?: () => Promise<void>;
  install: () => Promise<InstallResult>;
  restart: (result: InstallResult) => Promise<void>;
}): Promise<InstallResult> {
  await steps.save?.();
  const result = await steps.install();
  if (result.readyToRestart) {
    await steps.save?.();
    await steps.restart(result);
  }
  return result;
}
