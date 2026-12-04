import { join } from "node:path";
import {
  app,
  dialog,
  powerSaveBlocker,
  safeStorage,
  shell,
  type BaseWindow,
} from "electron";
import type { Chats } from "../shared/ipc";
import { BotProcess } from "./bot-process";
import { entries } from "./chats";
import { confirmIdle, restartBot } from "./queue";
import { wireRelay } from "./relay";
import { loadSettings, saveSettings, type Settings } from "./settings";
import { createSecrets } from "./secrets";
import { createTelegram } from "./telegram";
import { createTray } from "./tray";
import { createWindow } from "./window";

/** `idle` until the owner quits; `done` once the bot has stopped and the app may exit. */
let quitState: "idle" | "asking" | "stopping" | "done" = "idle";
let window: BaseWindow | undefined;
let blocker: number | undefined;

const logFailure = (what: string) => (error: unknown) =>
  console.error(`${what} failed:`, error);

function showWindow(): void {
  if (!window) return;
  window.show();
  window.focus();
}

/** Asks the owner for the bot's project folder, starting at the repo the app was built from; undefined on cancel. */
async function chooseProjectDir(): Promise<string | undefined> {
  const { canceled, filePaths } = await dialog.showOpenDialog({
    title: "Choose the bot's project folder",
    defaultPath: __DEFAULT_PROJECT_DIR__,
    properties: ["openDirectory"],
  });
  return canceled ? undefined : filePaths[0];
}

/** Keeps the Mac awake while the bot runs. */
function keepAwakeWhileRunning(bot: BotProcess): void {
  bot.on("state", () => {
    const running = bot.state === "running";
    if (running && blocker === undefined) {
      blocker = powerSaveBlocker.start("prevent-app-suspension");
    } else if (!running && blocker !== undefined) {
      powerSaveBlocker.stop(blocker);
      blocker = undefined;
    }
  });
}

async function offerTakeOver(bot: BotProcess): Promise<void> {
  const { response } = await dialog.showMessageBox({
    type: "question",
    message: "Another copy of the bot is running (npm start). Take it over?",
    buttons: ["Take over", "Cancel"],
    defaultId: 0,
    cancelId: 1,
  });
  if (response === 0) await bot.takeOver();
}

/** Saves the bot's chats when they changed; a failed save only costs the list at the next start. */
async function keepChats(
  file: string,
  settings: Settings,
  chats: Chats,
): Promise<void> {
  if (JSON.stringify(settings.chats) === JSON.stringify(chats)) return;
  settings.chats = chats;
  await saveSettings(file, settings).catch(logFailure("Saving the chats"));
}

async function main(): Promise<void> {
  const settingsFile = join(app.getPath("userData"), "settings.json");
  const settings = await loadSettings(settingsFile);
  const projectDir = settings.projectDir ?? (await chooseProjectDir());
  if (!projectDir) return app.quit();
  if (settings.projectDir !== projectDir) {
    settings.projectDir = projectDir;
    await saveSettings(settingsFile, settings);
  }

  const secrets = createSecrets(
    join(app.getPath("userData"), "token.bin"),
    safeStorage,
  );
  const bot = new BotProcess({
    projectDir,
    local: settings.local,
    token: await secrets.get(),
  });
  keepAwakeWhileRunning(bot);
  bot.on("running-elsewhere", () => {
    offerTakeOver(bot).catch(logFailure("Taking the bot over"));
  });

  // The chats Telegram may show: the bot's last report, kept in the settings.
  let list = entries(settings.chats);
  const allowed = (hash: string) => list.some((e) => e.hash === hash);
  const telegram = createTelegram({
    allowed,
    onOpen: () => relay?.sendChats(),
    start: list[0]?.hash,
  });
  const { window: win, sidebar } = createWindow(telegram.view);
  window = win;
  const relay = wireRelay(
    sidebar.webContents,
    bot,
    {
      event: () => ({ type: "chats", entries: list, open: telegram.current() }),
      select: (hash) => {
        if (allowed(hash)) telegram.open(hash);
        else console.warn(`Not one of the chats, not opened: ${hash}`);
      },
      update: (chats) => {
        list = entries(chats);
        void keepChats(settingsFile, settings, chats);
        // The chat shown is gone (or none was): the bot's own takes its place.
        const open = telegram.current();
        if ((open === undefined || !allowed(open)) && list[0])
          telegram.open(list[0].hash);
      },
    },
    {
      stored: async () => (await secrets.get()) !== undefined,
      save: async (token) => {
        await secrets.set(token);
        bot.token = token;
        await bot.restart();
      },
    },
  );
  win.on("close", (event) => {
    if (quitState !== "idle") return;
    event.preventDefault(); // closing the window hides it; the bot keeps running
    win.hide();
  });
  app.on("activate", showWindow);

  const tray = createTray(
    {
      show: showWindow,
      toggleLocal: (checked) => {
        void (async () => {
          if (!(await confirmIdle(bot, "Switch"))) return tray.refresh();
          bot.local = checked;
          settings.local = checked;
          await saveSettings(settingsFile, settings);
          tray.refresh();
          await bot.restart();
        })().catch(logFailure("Switching the Bot API server"));
      },
      showLog: () => {
        shell
          .openPath(join(projectDir, "data", "app.log"))
          .then((failure) => {
            if (failure) console.warn(`Could not open the log: ${failure}`);
          })
          .catch(logFailure("Opening the log"));
      },
      restart: () => {
        restartBot(bot).catch(logFailure("Restarting the bot"));
      },
      changeToken: () => {
        void (async () => {
          const { response } = await dialog.showMessageBox({
            type: "warning",
            message: "Forget the bot token and ask for a new one?",
            buttons: ["Change token", "Cancel"],
            defaultId: 1,
            cancelId: 1,
          });
          if (response !== 0 || !(await confirmIdle(bot, "Restart"))) return;
          await secrets.clear();
          bot.token = undefined;
          await bot.restart();
        })().catch(logFailure("Changing the token"));
      },
      quit: () => app.quit(),
    },
    () => bot.local,
  );

  // Quit asks the bot about a running job, then waits for the bot to stop before the app exits.
  app.on("before-quit", (event) => {
    if (quitState === "done") return;
    event.preventDefault();
    if (quitState !== "idle") return;
    quitState = "asking";
    void (async () => {
      if (!(await confirmIdle(bot, "Quit"))) {
        quitState = "idle";
        return;
      }
      quitState = "stopping";
      await bot.stop();
      quitState = "done";
      app.quit();
    })().catch((error: unknown) => {
      console.error("Quitting failed:", error);
      quitState = "done"; // do not trap the owner in an app that cannot stop its bot
      app.quit();
    });
  });

  await bot.start().catch(logFailure("Starting the bot"));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", showWindow);
  app
    .whenReady()
    .then(main)
    .catch((error: unknown) => {
      console.error("App failed to start", error);
      app.quit();
    });
}
