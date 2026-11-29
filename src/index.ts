import {
  enableBunny,
  enableGenius,
  enableYoutube,
  youtubeOff,
} from "./features/karaoke/index.ts";
import { config } from "./lib/config/config.ts";
import { reportAiTo } from "./lib/claude/ai-usage.ts";
import { setOwnerId } from "./lib/telegram/owner.ts";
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
const bot = createBot(config.botToken, missing);
reportAiTo(bot.api);
process.once("SIGINT", () => bot.stop());
process.once("SIGTERM", () => bot.stop());
// The karaoke and summary topics are laid out by the code: a restart shows a new layout at once.
const syncLibrary = async () => {
  await syncKaraoke(bot.api);
  await syncSummaries(bot.api);
};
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
