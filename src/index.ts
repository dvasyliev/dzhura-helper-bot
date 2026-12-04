import {
  enableBunny,
  enableGenius,
  enableYoutube,
  youtubeOff,
} from "./features/karaoke/index.ts";
import { parseArgs } from "node:util";
import { config } from "./lib/config/config.ts";
import { connect } from "./lib/bot-api/connect.ts";
import { setLocalApi } from "./lib/bot-api/local.ts";
import { reportAiTo } from "./lib/claude/ai-usage.ts";
import { setOwnerId } from "./lib/telegram/owner.ts";
import { createAppLink } from "./lib/app-link/index.ts";
import { parentLink } from "./lib/app-link/ipc.ts";
import { createBot } from "./bot.ts";
import { haltQueue } from "./lib/jobs/jobs.ts";
import { killPython } from "./lib/python/python.ts";
import { missingTools } from "./lib/tools/tools.ts";
import { syncKaraoke } from "./lib/library/karaoke.ts";
import { watchKaraoke } from "./lib/library/karaoke.watch.ts";
import { syncSummaries } from "./lib/library/summary.ts";

setOwnerId(config.ownerId);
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
else {
  const unset = Object.entries({
    GOOGLE_CLIENT_ID: config.googleClientId,
    GOOGLE_CLIENT_SECRET: config.googleClientSecret,
    YOUTUBE_PLAYLIST_ID: config.youtubePlaylistId,
  })
    .filter(([, v]) => !v)
    .map(([k]) => k);
  youtubeOff(unset);
  console.warn(`YouTube upload is off; not set: ${unset.join(", ")}`);
}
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
const bot = createBot(config.botToken, missing, server?.apiRoot);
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
  const app = createAppLink(bot.botInfo.id, link.send);
  link.onMessage((m) => void app.handle(m)); // handle logs its own failures
  await app.start();
}
// The karaoke and summary topics are laid out by the code: a restart shows a new layout at once.
const syncLibrary = async () => {
  await syncKaraoke(bot.api);
  await syncSummaries(bot.api);
};
if (!stopped)
  await bot.start({
    onStart: (me) => {
      console.log(`@${me.username} started`);
      syncLibrary().catch((error) => {
        console.error(
          "Syncing the karaoke and summary topics at start failed:",
          error,
        );
      });
      // A song made by a script or another session shows up in the karaoke topic too.
      stopWatching = watchKaraoke(() => {
        syncKaraoke(bot.api).catch((error) => {
          console.error(
            "Syncing the karaoke topic after a change failed:",
            error,
          );
        });
      });
    },
  });
