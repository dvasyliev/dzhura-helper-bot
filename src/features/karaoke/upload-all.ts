// Uploads the karaoke videos already made to Bunny Stream and to YouTube, whichever have their keys in .env: each
// version not there yet, the HQ copy when it exists. With --again, the named songs are uploaded again, replacing the
// earlier copies; --to bunny or --to youtube uploads to that one only. Then, with BUNNY_API_KEY, it updates the karaoke page and prints its address.
// Usage: npm run karaoke:upload [-- [--again] [--to bunny|youtube] "<folder in data/karaoke>" ...]; the bot's cards show the links after its restart.
import { existsSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { bunnyLinks, bunnyStream } from "../../lib/bunny/stream.ts";
import { config } from "../../lib/config/config.ts";
import { songs } from "../../lib/library/karaoke.ts";
import { uploads } from "../../lib/video/uploads.ts";
import { enableBunny, updatePage } from "./upload.ts";
import { youtube } from "./youtube.ts";

const BUNNY_STORE = "data/bunny.json";
const YOUTUBE_STORE = "data/youtube.json";

const { values, positionals: only } = parseArgs({
  allowPositionals: true,
  options: {
    again: { type: "boolean", default: false },
    to: { type: "string" },
  },
});
const wanted = (name: string) => !values.to || values.to === name;
if (values.again && only.length === 0)
  throw new Error("--again needs the songs' folders");

type Target = {
  name: string;
  done: () => Record<string, string>;
  publish: (file: string, title: string, original: string) => Promise<string>;
};
const targets: Target[] = [];
if (config.bunnyLibraryId && config.bunnyApiKey && wanted("bunny")) {
  const stream = bunnyStream({
    libraryId: config.bunnyLibraryId,
    apiKey: config.bunnyApiKey,
    storeFile: BUNNY_STORE,
  });
  enableBunny({
    libraryId: config.bunnyLibraryId,
    apiKey: config.bunnyApiKey,
    accountKey: config.bunnyAccountKey,
  });
  targets.push({
    name: "Bunny",
    done: () => bunnyLinks(BUNNY_STORE),
    publish: (file, title) => stream.publish({ file, title }),
  });
}
if (
  config.googleClientId &&
  config.googleClientSecret &&
  config.youtubePlaylistId &&
  wanted("youtube")
) {
  const channel = youtube({
    clientId: config.googleClientId,
    clientSecret: config.googleClientSecret,
    playlistId: config.youtubePlaylistId,
    storeFile: YOUTUBE_STORE,
  });
  targets.push({
    name: "YouTube",
    done: () => uploads(YOUTUBE_STORE),
    publish: async (file, title, original) =>
      (
        await channel.publish(
          { file, title, description: `Original: ${original}` },
          async (url, code) =>
            console.log(`Sign in to YouTube: open ${url} and enter ${code}`),
        )
      ).url,
  });
}
if (targets.length === 0)
  throw new Error("No Bunny or YouTube keys in .env (see .env.example)");

const all = (await songs()).filter(
  (s) => only.length === 0 || only.includes(s.folder),
);
const missing = only.filter((f) => !all.some((s) => s.folder === f));
if (missing.length) throw new Error(`No karaoke in data/karaoke/${missing}`);
for (const target of targets) {
  const done = target.done();
  for (const song of all) {
    for (const { file } of Object.values(song.files)) {
      const title = path.basename(file, ".mp4");
      if (done[title] && !values.again) continue;
      const hq = `${file.slice(0, -".mp4".length)} (HQ).mp4`;
      console.log(`${target.name}: uploading ${title}…`);
      const url = await target.publish(
        existsSync(hq) ? hq : file,
        title,
        `https://www.youtube.com/watch?v=${song.id}`,
      );
      console.log(`✅ ${title}\n   ${url}`);
    }
  }
}
const page = await updatePage();
if (page) console.log(`📄 Karaoke page: ${page}`);
