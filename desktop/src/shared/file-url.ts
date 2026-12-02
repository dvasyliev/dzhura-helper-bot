/** The custom scheme the window loads local files through; main serves it, limited to `data/`. */
export const FILE_SCHEME = "dzhura-file";
/** `standard` URLs need a host; the file's absolute path is the one encoded path segment after it. */
const HOST = "file";

/** The window's address for a local file. An empty path (a file only the phone has) gives an address main refuses. */
export function fileUrl(path: string): string {
  return `${FILE_SCHEME}://${HOST}/${encodeURIComponent(path)}`;
}
