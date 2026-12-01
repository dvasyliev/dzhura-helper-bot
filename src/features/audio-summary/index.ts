import { Composer, type Context } from "grammy";
import type { Message } from "grammy/types";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import type { Feature } from "../../lib/feature/types.ts";
import {
  download,
  MAX_DOWNLOAD_BYTES,
  TOO_BIG,
} from "../../lib/input/input.ts";
import {
  AUDIO_SUMMARY_DIR,
  findVideo,
  newVideoDir,
} from "../../lib/library/summary.ts";
import { replyToOrigin } from "../../lib/telegram/origin.ts";
import { bold, HTML, problem } from "../../lib/text/format.ts";
import { describe } from "../summary/index.ts";

/** A sent recording: its Telegram file_unique_id (the same file sent again has the same), size, folder title and extension. */
type Recording = { id: string; size?: number; title: string; ext: string };

/** The recording in `message`: a voice message, an audio, a video, a video note, or an audio or video sent as a file. */
function recording(message: Message): Recording | undefined {
  const named = (
    file: { file_unique_id: string; file_size?: number; file_name?: string },
    title: string,
    ext: string,
  ): Recording => {
    const name = file.file_name ?? "";
    return {
      id: file.file_unique_id,
      size: file.file_size,
      title: path.parse(name).name || title,
      ext: path.extname(name) || ext,
    };
  };
  if (message.voice) return named(message.voice, "Voice message", ".ogg");
  if (message.audio) return named(message.audio, "Audio", ".mp3");
  if (message.video) return named(message.video, "Video", ".mp4");
  if (message.video_note)
    return named(message.video_note, "Video note", ".mp4");
  const doc = message.document;
  if (doc && /^(audio|video)\//.test(doc.mime_type ?? ""))
    return named(doc, "Recording", "");
  return undefined;
}

const composer = new Composer<Context>();

composer.on("message", async (ctx, next) => {
  const sent = recording(ctx.message);
  if (!sent) return next();
  const reply = (text: string) =>
    ctx.reply(text, { ...HTML, ...replyToOrigin(ctx.chat.id) });
  if ((sent.size ?? 0) > MAX_DOWNLOAD_BYTES) return reply(TOO_BIG);
  try {
    // Sent before: its folder holds the file, and the card when it was described.
    if (!(await findVideo(sent.id))) {
      const data = await download(ctx);
      const dir = await newVideoDir(
        sent.id,
        { title: sent.title, categories: [], chapters: [], source: "audio" },
        AUDIO_SUMMARY_DIR,
      );
      await writeFile(path.join(dir, `source${sent.ext}`), data);
    }
    await describe(ctx.api, sent.id);
  } catch (error) {
    await reply(`⚠️ ${bold("Error")}\n${problem(error)}`);
  }
});

export const audioSummary: Feature = {
  id: "audio_summary",
  title: "🎙 Audio summary",
  needs: ["claude", "ffmpeg"],
  hint: `🎙 ${bold("Audio summary")}\nSend a voice message, an audio or a video (up to 20 MB) and I'll title and describe it in Ukrainian; a summary and its audio are a button away.`,
  composer,
};
