// Makes the karaoke videos again with the current lyrics, colours and look: each song's versions made before, or both
// for a song not made yet. Finished steps (download, vocal split, transcript) are reused. With the Bunny keys set,
// each new video replaces its copy on Bunny Stream and the karaoke page is updated (YouTube: npm run karaoke:upload).
// Usage: npm run karaoke:remake [-- "<folder in data/karaoke>" ...]; with no folders, every song made before. Run it while
// the bot is idle.
import path from "node:path";
import { parseArgs } from "node:util";
import { config } from "../../lib/config/config.ts";
import { readJsonOrUndefined } from "../../lib/fs/json.ts";
import { KARAOKE_META, songs } from "../../lib/library/karaoke.ts";
import type { Version } from "../../lib/video/version.ts";
import { enableGenius, runKaraoke } from "./pipeline.ts";
import { enableBunny, uploadToBunny } from "./upload.ts";

const DIR = "data/karaoke";

const { positionals: only } = parseArgs({ allowPositionals: true });
if (config.geniusToken) enableGenius(config.geniusToken);
if (config.bunnyLibraryId && config.bunnyApiKey)
  enableBunny({
    libraryId: config.bunnyLibraryId,
    apiKey: config.bunnyApiKey,
    accountKey: config.bunnyAccountKey,
  });

const made = new Map(
  (await songs(DIR)).map((s) => [s.folder, Object.keys(s.files) as Version[]]),
);
const failed: string[] = [];
for (const folder of only.length ? only : [...made.keys()]) {
  const meta = await readJsonOrUndefined(
    path.join(DIR, folder, "meta.json"),
    KARAOKE_META,
  );
  if (!meta) continue; // not a song's folder (the models)
  const versions = made.get(folder) ?? (["music", "vocals"] as Version[]);
  console.log(`🎤 ${folder}: ${versions.join(", ")}`);
  const job = {
    url: `https://www.youtube.com/watch?v=${meta.id}`,
    id: meta.id,
    versions,
  };
  let problem: string | undefined;
  for await (const event of runKaraoke(job)) {
    if ("step" in event) console.log(`   ${event.step}`);
    else if ("video" in event) {
      console.log(`   ✅ ${event.video}`);
      const title = path.basename(event.video, ".mp4");
      try {
        const url = await uploadToBunny({ file: event.full, title });
        if (url) console.log(`   ☁️ ${url}`);
      } catch (error) {
        problem = `${title} not uploaded to Bunny: ${String(error)}`;
      }
    } else if ("guessedLyrics" in event)
      console.log("   ⚠️ no lyrics found, made from the recognised ones");
    else problem = event.error;
  }
  if (problem) {
    console.log(`   ⚠️ ${problem}`);
    failed.push(`${folder}: ${problem}`);
  }
}
if (failed.length) console.log(`\nNot made:\n${failed.join("\n")}`);
