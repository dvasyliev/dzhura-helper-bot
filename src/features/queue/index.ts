import { Composer, type Context } from "grammy";
import {
  BACK_DATA,
  CANCEL_DATA,
  PICK_DATA,
  STOP_DATA,
  cancelJob,
  isQueueMessage,
  queueKeyboard,
  queueText,
  stopJob,
} from "../../lib/jobs/jobs.ts";
import { HTML } from "../../lib/text/format.ts";
import { replyToOrigin } from "../../lib/telegram/origin.ts";

export const QUEUE_COMMAND = {
  command: "queue",
  description: "🕒 Job queue",
};

export const queue = new Composer<Context>();

queue.command("queue", (ctx) =>
  ctx.reply(queueText(), {
    ...HTML,
    ...replyToOrigin(ctx.chat!.id),
    reply_markup: queueKeyboard(),
  }),
);

queue.callbackQuery(CANCEL_DATA, async (ctx) => {
  const messageId = ctx.callbackQuery.message?.message_id;
  const own = messageId !== undefined && isQueueMessage(messageId);
  const cancelled = cancelJob(Number(ctx.match[1]));
  await ctx.answerCallbackQuery({
    text: cancelled ? "Cancelled" : "Already finished",
  });
  // A job's own «In queue» message is edited by cancelJob; the /queue list is refreshed here.
  if (own) return;
  try {
    await ctx.editMessageText(queueText(), {
      ...HTML,
      reply_markup: queueKeyboard(),
    });
  } catch (error) {
    // Telegram rejects an edit that changes nothing («message is not modified»); the list is already current.
    console.error("Queue: refreshing the /queue message failed:", error);
  }
});

// «✖️ Cancel» opens the menu of the waiting jobs under the list; «⬅️ Back» closes it.
for (const [data, picking] of [
  [PICK_DATA, true],
  [BACK_DATA, false],
] as const)
  queue.callbackQuery(data, async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx
      .editMessageReplyMarkup({ reply_markup: queueKeyboard(picking) })
      .catch((error: unknown) =>
        // Telegram rejects an edit that changes nothing (the queue emptied meanwhile); the next /queue is current.
        console.error("Queue: editing the /queue buttons failed:", error),
      );
  });

queue.callbackQuery(STOP_DATA, (ctx) =>
  ctx.answerCallbackQuery({
    text: stopJob(Number(ctx.match[1])) ? "Stopping…" : "Already finished",
  }),
);
