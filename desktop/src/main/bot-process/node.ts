import { access, readdir } from "node:fs/promises";
import { join } from "node:path";
import { run } from "./run";

const BREW_NODE_24 = "/opt/homebrew/opt/node@24/bin/node";
const BREW_NODE = "/opt/homebrew/bin/node";

/** Orders version folder names such as `v24.10.1`, newest first. */
function newestFirst(a: string, b: string): number {
  const pa = a.slice(1).split(".").map(Number);
  const pb = b.slice(1).split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (pb[i] ?? 0) - (pa[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** The node binaries of every v24 a version manager installed in `root`, newest first. */
async function installed(root: string, binary: string): Promise<string[]> {
  let names: string[];
  try {
    names = await readdir(root);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; // the manager is not installed
    throw error;
  }
  return names
    .filter((name) => name.startsWith("v24."))
    .sort(newestFirst)
    .map((name) => join(root, name, binary));
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; // the candidate is not there
    throw error;
  }
}

/** A Node 24 for the bot: nvm, fnm, brew's `node@24`, then brew's `node` when it is v24. Electron cannot run the bot itself. */
export async function findNode24(home: string): Promise<string | undefined> {
  const candidates = [
    ...(await installed(join(home, ".nvm/versions/node"), "bin/node")),
    ...(await installed(
      join(home, ".local/share/fnm/node-versions"),
      "installation/bin/node",
    )),
    BREW_NODE_24,
  ];
  for (const candidate of candidates) {
    if (await exists(candidate)) return candidate;
  }
  if (
    (await exists(BREW_NODE)) &&
    (await run(BREW_NODE, ["--version"])).trim().startsWith("v24.")
  ) {
    return BREW_NODE;
  }
  return undefined;
}
