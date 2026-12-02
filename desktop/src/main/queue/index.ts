import { randomUUID } from "node:crypto";
import { dialog } from "electron";
import { z } from "zod";
import type { BotProcess } from "../bot-process";

const ANSWER_TIMEOUT_MS = 3000;

const answerSchema = z.object({
  type: z.literal("queue"),
  requestId: z.string(),
  busy: z.boolean(),
});

/** Asks the bot whether a job is running. No answer in 3 s (a dead bot cannot answer) counts as not busy. */
function isBusy(bot: BotProcess): Promise<boolean> {
  if (bot.state !== "running") return Promise.resolve(false); // nothing to ask
  const requestId = randomUUID();
  return new Promise((resolve) => {
    const finish = (busy: boolean) => {
      clearTimeout(timer);
      bot.off("message", onMessage);
      resolve(busy);
    };
    const onMessage = (m: unknown) => {
      const answer = answerSchema.safeParse(m);
      if (answer.success && answer.data.requestId === requestId) {
        finish(answer.data.busy);
      }
    };
    const timer = setTimeout(() => finish(false), ANSWER_TIMEOUT_MS);
    bot.on("message", onMessage);
    bot.send({ type: "queue", requestId });
  });
}

/** Whether to go on with `verb` ("Quit", "Restart", "Switch"): true at once when no job runs, else the owner decides. */
export async function confirmIdle(
  bot: BotProcess,
  verb: string,
): Promise<boolean> {
  if (!(await isBusy(bot))) return true;
  const { response } = await dialog.showMessageBox({
    type: "warning",
    message: `A job is still running. ${verb} anyway?`,
    buttons: [verb, "Cancel"],
    defaultId: 1,
    cancelId: 1,
  });
  return response === 0;
}

/** Restarts the bot after the same busy check. */
export async function restartBot(bot: BotProcess): Promise<void> {
  if (await confirmIdle(bot, "Restart")) await bot.restart();
}
