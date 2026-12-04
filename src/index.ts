import {
  enableBunny,
  enableGenius,
  enableYoutube,
} from "./features/karaoke/index.ts";
import { parseArgs } from "node:util";
import { config } from "./lib/config/config.ts";
import { connect } from "./lib/bot-api/connect.ts";
import { setLocalApi } from "./lib/bot-api/local.ts";
import { reportAiTo } from "./lib/claude/ai-usage.ts";
import { ownerIsSet, setOwnerId } from "./lib/telegram/owner.ts";
import { loadOwner, saveOwner } from "./lib/config/owner-file.ts";
import { createPairing } from "./lib/telegram/pairing.ts";
import type { Binding } from "./lib/telegram/bind-owner.ts";
import { createAppLink } from "./lib/app-link/index.ts";
import { parentLink } from "./lib/app-link/ipc.ts";
import { createBot } from "./bot.ts";
import { haltQueue } from "./lib/jobs/jobs.ts";
import { killPython } from "./lib/python/python.ts";
import { missingTools } from "./lib/tools/tools.ts";
import { startLibrarySync } from "./lib/library/auto.ts";

const DATA_DIR = "data";
// The owner: the settings, else the one bound earlier. Neither: whoever sends the pairing code (below).
const knownOwner = config.ownerId ?? (await loadOwner(DATA_DIR));
setOwnerId(knownOwner);
if (config.bunnyLibraryId && config.bunnyApiKey)
  enableBunny({
    libraryId: config.bunnyLibraryId,
    apiKey: config.bunnyApiKey,
    accountKey: config.bunnyAccountKey,
  });
if (
  config.googleClientId &&
  config.googleClientSecret &&
  config.youtubePlaylistId
)
  enableYoutube({
    clientId: config.googleClientId,
    clientSecret: config.googleClientSecret,
    playlistId: config.youtubePlaylistId,
  });
if (config.geniusToken) enableGenius(config.geniusToken);
const missing = await missingTools();
if (missing.size)
  console.warn(
    `Not installed: ${[...missing].join(", ")}; the menu marks the features that need them.`,
  );
// `npm start -- --local`: the local Bot API server (no 20 MB download limit); without it, the cloud one.
const { values: flags } = parseArgs({
  options: { local: { type: "boolean", default: false } },
});
const server = await connect(config.botToken, flags.local, {
  apiId: config.telegramApiId,
  apiHash: config.telegramApiHash,
});
setLocalApi(server !== undefined);
// Started by the Mac app: it is told which chats to show.
const link = process.env.DZHURA_APP === "1" ? parentLink() : undefined;
// What needs the owner's id (the library sync) waits for the binding.
let resolveBound = () => {};
const bound = new Promise<void>((resolve) => (resolveBound = resolve));
let binding: Binding | undefined;
let appLink: ReturnType<typeof createAppLink> | undefined;
if (ownerIsSet()) resolveBound();
else {
  const pairing = createPairing();
  binding = {
    pairing,
    onBound: async (id) => {
      setOwnerId(id);
      try {
        await saveOwner(DATA_DIR, id);
      } catch (error) {
        // Bound until a restart; then the owner is asked for a code again.
        console.error("data/owner.json not saved:", error);
      }
      appLink?.paired();
      resolveBound();
    },
    onNewCode: (code) => announce(code),
  };
}
function announce(code: string) {
  console.log(`Open your bot and send: /start ${code}`);
  link?.send({ type: "pairing", code });
}
const bot = createBot(config.botToken, missing, server?.apiRoot, binding);
reportAiTo(bot.api);
// The local server goes only after the bot has stopped: stopping confirms the last update through it.
let stopped = false;
let stopWatching: (() => void) | undefined;
const stop = async () => {
  stopped = true; // a stop during startup keeps the bot from starting after it
  stopWatching?.();
  haltQueue(); // before the kill: a job ending with its script must not start the next one
  await bot.stop();
  killPython();
  server?.stop();
};
// Whatever way the bot ends, no script outlives it. SIGTERM, because uv forwards it to python; a SIGKILL would stop
// only uv and leave python running. The SIGKILL timer cannot fire in a synchronous exit handler, and that is fine.
process.on("exit", killPython);
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
link?.onDisconnect(() => void stop()); // the app quit
if (link && !process.connected) void stop(); // it quit while the bot was getting ready
// getMe first: the app lists the bot's chat by its id.
await bot.init();
if (link) {
  const app = (appLink = createAppLink(
    bot.botInfo.id,
    link.send,
    undefined,
    () => (ownerIsSet() ? undefined : binding?.pairing.code),
  ));
  link.onMessage((m) => void app.handle(m)); // handle logs its own failures
  await app.start();
}
if (binding) announce(binding.pairing.code);
if (!stopped)
  await bot.start({
    onStart: (me) => {
      console.log(`@${me.username} started`);
      // The library group follows the disk: now, and on every change of a book, summary or song. It needs the owner.
      void bound.then(() => {
        if (!stopped) stopWatching = startLibrarySync(bot.api);
      });
    },
  });
