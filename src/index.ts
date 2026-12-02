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
import { publish } from "./features/library/index.ts";
import { createMirror } from "./lib/mirror/index.ts";
import { parentLink } from "./lib/mirror/ipc.ts";
import { createBot } from "./bot.ts";
import { missingTools } from "./lib/tools/tools.ts";
import { syncKaraoke } from "./lib/library/karaoke.ts";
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
// Started by the Mac app: the owner's chat and the library topics are mirrored to its window.
const link = process.env.DZHURA_APP === "1" ? parentLink() : undefined;
const mirror =
  link &&
  createMirror(
    config.ownerId,
    link.send,
    () => publish(bot.api, async () => {}), // the first sync runs unseen: the app shows its topics as they come
  );
const bot = createBot(config.botToken, missing, server?.apiRoot, mirror);
reportAiTo(bot.api);
// The local server goes only after the bot has stopped: stopping confirms the last update through it.
let stopped = false;
const stop = async () => {
  stopped = true; // a stop during startup keeps the bot from starting after it
  await bot.stop();
  server?.stop();
};
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
link?.onDisconnect(() => void stop()); // the app quit
if (link && !process.connected) void stop(); // it quit while the bot was getting ready
// getMe first: the app shows the bot as running once it has the history, so the bot must be able to take updates by then
await bot.init();
if (link && mirror) {
  const { handle } = await mirror.attach(bot);
  link.onMessage((m) => void handle(m)); // handle logs and shows its own failures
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
    },
  });
