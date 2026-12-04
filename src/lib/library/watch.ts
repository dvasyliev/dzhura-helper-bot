import { mkdirSync, watch } from "node:fs";

/**
 * Calls `onChange` with the relative paths that changed in `dir`, `delayMs` after the last change of a file
 * matching `shown`; a burst of writes makes one call. Returns the function that stops watching.
 */
export function watchDir(
  dir: string,
  shown: RegExp,
  onChange: (files: Set<string>) => void,
  delayMs = 10_000,
): () => void {
  mkdirSync(dir, { recursive: true });
  let timer: NodeJS.Timeout | undefined;
  const changed = new Set<string>();
  const watcher = watch(dir, { recursive: true }, (_event, file) => {
    if (!file || !shown.test(file)) return;
    changed.add(file);
    clearTimeout(timer);
    timer = setTimeout(() => {
      const files = new Set(changed);
      changed.clear();
      onChange(files);
    }, delayMs);
  });
  watcher.on("error", (error) =>
    console.error(`Watching ${dir} failed:`, error),
  );
  return () => {
    clearTimeout(timer);
    watcher.close();
  };
}
