import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
/** A version check answers at once; this only catches a hung program. */
const TIMEOUT_MS = 10_000;

/** A Python extra of `pyproject.toml` (one per feature), checked by importing one library of it. */
type PyTool =
  "py-audiobook" | "py-karaoke" | "py-summary" | "py-translate" | "py-pdf";

/** A program or Python extra a feature needs that the bot cannot install itself. `libass` is the ffmpeg build that draws subtitles. */
export type Tool = "ffmpeg" | "libass" | "pandoc" | "claude" | PyTool;

/** The library whose import shows that the extra is installed. */
const SENTINEL: Record<PyTool, string> = {
  "py-audiobook": "holos_mlx",
  "py-karaoke": "audio_separator",
  "py-summary": "mlx_whisper",
  "py-translate": "spacy",
  "py-pdf": "docling",
};

const PY_TOOLS = Object.keys(SENTINEL) as PyTool[];

/** `uv sync` removes the extras left out of the command, so the advice says to list them all. */
function pyInstall(tool: PyTool): string {
  return `uv sync --extra ${tool.slice(3)} (list every extra you use in one command, for example uv sync --extra audiobook --extra karaoke: uv sync removes the extras you leave out)`;
}

const INSTALL: Record<Tool, string> = {
  ...(Object.fromEntries(
    PY_TOOLS.map((tool) => [tool, pyInstall(tool)]),
  ) as Record<PyTool, string>),
  ffmpeg: "brew install ffmpeg",
  libass:
    "brew uninstall ffmpeg; brew tap homebrew-ffmpeg/ffmpeg && brew install homebrew-ffmpeg/ffmpeg/ffmpeg",
  pandoc: "brew install pandoc",
  claude: "Claude Code, signed in: see SETUP.md, step 1",
};

/** The stdout of `command`, or undefined when it is not installed or fails. */
async function output(
  command: string,
  args: string[],
): Promise<string | undefined> {
  try {
    return (await run(command, args, { timeout: TIMEOUT_MS })).stdout;
  } catch {
    return undefined; // not installed: the caller reports it as missing
  }
}

const PROBE =
  "import importlib.util, sys; print(' '.join(m for m in sys.argv[1:] if importlib.util.find_spec(m) is None))";

/** The Python extras whose library does not import; all of them when uv or `.venv` is missing. `--no-sync` keeps the probe from installing or removing anything. */
async function missingExtras(): Promise<PyTool[]> {
  const sentinels = PY_TOOLS.map((tool) => SENTINEL[tool]);
  const printed = await output("uv", [
    "run",
    "--no-sync",
    "--quiet",
    "python",
    "-c",
    PROBE,
    ...sentinels,
  ]);
  if (printed === undefined) return PY_TOOLS;
  const absent = new Set(printed.split(/\s+/));
  return PY_TOOLS.filter((tool) => absent.has(SENTINEL[tool]));
}

/** The tools not on this Mac; checked once at start, so a newly installed one needs a restart. */
export async function missingTools(): Promise<Set<Tool>> {
  const [filters, pandoc, claude, extras] = await Promise.all([
    output("ffmpeg", ["-hide_banner", "-filters"]),
    output("pandoc", ["--version"]),
    output("claude", ["--version"]),
    missingExtras(),
  ]);
  const missing = new Set<Tool>();
  if (filters === undefined) missing.add("ffmpeg");
  if (!filters || !/^\s*\S*\s+ass\s/m.test(filters)) missing.add("libass");
  if (pandoc === undefined) missing.add("pandoc");
  if (claude === undefined) missing.add("claude");
  for (const extra of extras) missing.add(extra);
  return missing;
}

/** Which of `needs` are missing, each with how to install it. */
export function missingFor(
  needs: Tool[] | undefined,
  missing: ReadonlySet<Tool>,
): { tool: Tool; install: string }[] {
  return (needs ?? [])
    .filter((tool) => missing.has(tool))
    .map((tool) => ({ tool, install: INSTALL[tool] }));
}
