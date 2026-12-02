let show: ((messageId: number, paths: string[]) => void) | undefined;

/** Sets what `showFiles` does; the mirror's wiring sets it, so the code that sends a «Done» does not import the record. */
export function setShowFiles(
  fn: ((messageId: number, paths: string[]) => void) | undefined,
): void {
  show = fn;
}

/**
 * Attaches the result files at `paths` to the «Done» message `messageId`, for the app to play; nothing until set.
 * A failure is logged, never thrown: showing files must not break the feature that sent the message.
 */
export function showFiles(messageId: number, paths: string[]): void {
  try {
    show?.(messageId, paths);
  } catch (error) {
    console.error(`Showing files under message ${messageId} failed:`, error);
  }
}
