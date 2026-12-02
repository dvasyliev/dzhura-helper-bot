import { join } from "node:path";
import {
  app,
  dialog,
  powerSaveBlocker,
  shell,
  type BrowserWindow,
} from "electron";
import { BotProcess } from "./bot-process";
import { handleFiles, registerFileScheme } from "./files";
import { confirmIdle, restartBot } from "./queue";
import { wireRelay } from "./relay";
import { loadSettings, saveSettings } from "./settings";
import { createTray } from "./tray";
import { createWindow } from "./window";

registerFileScheme(); // before the app is ready

/** `idle` until the owner quits; `done` once the bot has stopped and the app may exit. */
let quitState: "idle" | "asking" | "stopping" | "done" = "idle";
let window: BrowserWindow | undefined;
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

async function main(): Promise<void> {
  const settingsFile = join(app.getPath("userData"), "settings.json");
  const settings = await loadSettings(settingsFile);
  const projectDir = settings.projectDir ?? (await chooseProjectDir());
  if (!projectDir) return app.quit();
  if (settings.projectDir !== projectDir) {
    settings.projectDir = projectDir;
    await saveSettings(settingsFile, settings);
  }

  handleFiles(join(projectDir, "data"));
  const bot = new BotProcess({ projectDir, local: settings.local });
  keepAwakeWhileRunning(bot);
  bot.on("running-elsewhere", () => {
    offerTakeOver(bot).catch(logFailure("Taking the bot over"));
  });

  const win = createWindow();
  window = win;
  wireRelay(win, bot, projectDir);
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
