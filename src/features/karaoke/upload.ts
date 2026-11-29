import type { Context } from "grammy";
import { bunnySite } from "../../lib/bunny/site.ts";
import { bunnyLinks, bunnyStream } from "../../lib/bunny/stream.ts";
import { songs } from "../../lib/library/karaoke.ts";
import { pageFiles } from "./page.ts";
import { replyToOrigin } from "../../lib/telegram/origin.ts";
import {
  bold,
  code as codeHtml,
  escape,
  HTML,
  problem,
} from "../../lib/text/format.ts";
import { friendly } from "./messages.ts";
import { youtube } from "./youtube.ts";

/** Where made karaoke videos go: Bunny Stream when it is set up, else YouTube, else nowhere (sent to Telegram). */

let channel: ReturnType<typeof youtube> | undefined;
/** Bunny Stream: when on, videos go there instead of YouTube. */
let stream: ReturnType<typeof bunnyStream> | undefined;
/** The karaoke page on Bunny, updated after each upload; on with the account API key. */
let site: ReturnType<typeof bunnySite> | undefined;
const STREAM_STORE = "data/bunny.json";
/** Why each made video is not uploaded: shown as an upload error, so the owner sees it. */
let youtubeOffReason: string | undefined;

/** Whether made videos are uploaded somewhere: then the job has an upload step. */
export const uploading = () => !!(stream || channel);

/** Turns on the upload to Bunny Stream; the entry calls it when the settings have the library and its key. */
export function enableBunny(settings: {
  libraryId: string;
  apiKey: string;
  /** The account API key: with it the karaoke page is kept up to date too. */
  accountKey?: string;
}): void {
  stream = bunnyStream({ ...settings, storeFile: STREAM_STORE });
  site = settings.accountKey
    ? bunnySite({
        apiKey: settings.accountKey,
        storeFile: "data/bunny-site.json",
      })
    : undefined;
}

/** Rebuilds the karaoke page from the songs on Bunny Stream; resolves with its address, undefined when it is off. */
export async function updatePage(): Promise<string | undefined> {
  if (!site) return undefined;
  return site.publish(await pageFiles(await songs(), bunnyLinks(STREAM_STORE)));
}

/** Turns on the upload to YouTube; the entry calls it when the settings have the Google client and the playlist. */
export function enableYoutube(settings: {
  clientId: string;
  clientSecret: string;
  playlistId: string;
}): void {
  channel = youtube({ ...settings, storeFile: "data/youtube.json" });
  youtubeOffReason = undefined;
}

/** Turns off the upload to YouTube; the entry calls it with the settings it lacks. */
export function youtubeOff(missing: string[]): void {
  channel = undefined;
  youtubeOffReason = `The upload is off; not set: ${missing.join(", ")}`;
}

/**
 * Uploads a made video to Bunny Stream and to YouTube, whichever are on (`started` runs first), reporting each failure
 * in `chatId`. `link`: «✅ name» and its URLs, undefined when it was uploaded nowhere.
 */
export async function upload(
  ctx: Context,
  chatId: number,
  video: { file: string; title: string; original: string },
  started: () => Promise<void>,
): Promise<{ link?: string; notInPlaylist: boolean }> {
  const failed = (where: string, error: unknown) =>
    ctx.api.sendMessage(
      chatId,
      `⚠️ ${bold(`Didn't upload to ${where}`)}\n${problem(friendly(error))}`,
      { ...HTML, ...replyToOrigin(chatId) },
    );
  if (youtubeOffReason && !stream)
    await ctx.api.sendMessage(
      chatId,
      `⚠️ ${bold("Didn't upload to YouTube")}\n${escape(youtubeOffReason)}`,
      { ...HTML, ...replyToOrigin(chatId) },
    );
  if (uploading()) await started();
  const urls: string[] = [];
  let notInPlaylist = false;
  if (stream) {
    try {
      urls.push(await stream.publish(video));
      // The video is on Bunny now: a page that fails to update is reported, not turned into an upload failure.
      await updatePage().catch((error: unknown) =>
        failed("the karaoke page", error),
      );
    } catch (error) {
      await failed("Bunny Stream", error);
    }
  }
  if (channel) {
    try {
      const { url, inPlaylist } = await channel.publish(
        {
          file: video.file,
          title: video.title,
          description: `Original: ${video.original}`,
        },
        (url, code) => askLogin(ctx, chatId, url, code),
      );
      urls.push(inPlaylist ? url : `${url}\n(not added to the playlist)`);
      notInPlaylist = !inPlaylist;
    } catch (error) {
      await failed("YouTube", error);
    }
  }
  if (urls.length === 0) return { notInPlaylist };
  const link = `✅ ${bold(escape(video.title))}\n${urls.map(escape).join("\n")}`;
  return { link, notInPlaylist };
}

/** How to log in, then the code alone, so it is easy to copy. */
async function askLogin(
  ctx: Context,
  chatId: number,
  url: string,
  code: string,
) {
  await ctx.api.sendMessage(
    chatId,
    `🎤 ${bold("Sign in to upload to YouTube")}\nOpen ${escape(url)}, enter the code from the next message and pick the account with the channel. ` +
      "If Google warns that the app isn't verified, press «Continue». After you sign in, the upload continues by itself.",
    HTML,
  );
  await ctx.api.sendMessage(chatId, codeHtml(escape(code)), HTML);
}
