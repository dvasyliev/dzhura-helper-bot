import path from "node:path";

/** SBPL string literal. */
const quote = (s: string) =>
  `"${s.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

/** The folders above `dir`, from the root down. */
function ancestors(dir: string): string[] {
  const up = [];
  for (let d = path.dirname(dir); d !== path.dirname(d); d = path.dirname(d))
    up.unshift(d);
  return ["/", ...up];
}

/**
 * The `sandbox-exec` profile of the local Bot API server: no reading or writing in the home folder except its working
 * folder `dir` (read and write) and the folder of its binary `bin` (read); no writing anywhere else. In SBPL the last
 * matching rule wins, so the openings come after the denials.
 */
export function sandboxProfile(paths: {
  bin: string;
  dir: string;
  home: string;
}): string {
  return [
    "(version 1)",
    "(allow default)",
    `(deny file-read* file-write* (subpath ${quote(paths.home)}))`,
    '(deny file-read* (subpath "/Volumes"))',
    '(deny file-write* (subpath "/"))',
    '(allow file-write* (literal "/dev/null"))',
    // The server checks the path to its folder: the folders above it may be looked up, not listed or read.
    `(allow file-read-metadata ${ancestors(paths.dir)
      .map((d) => `(literal ${quote(d)})`)
      .join(" ")})`,
    `(allow file-read* (subpath ${quote(path.dirname(paths.bin))}))`,
    `(allow file-read* file-write* (subpath ${quote(paths.dir)}))`,
  ].join("\n");
}
