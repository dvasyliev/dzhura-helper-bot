import { Menu, nativeImage, Tray } from "electron";

export type TrayActions = {
  show(): void;
  /** Called with the new checkbox state; the tray shows `isLocal()` again afterwards. */
  toggleLocal(checked: boolean): void;
  showLog(): void;
  restart(): void;
  /** Forgets the stored token and starts the bot again, which asks for one if the env file has none. */
  changeToken(): void;
  quit(): void;
};

/** The menu bar item with the app's menu; `refresh` rebuilds the menu after the local setting changed. */
export function createTray(
  actions: TrayActions,
  isLocal: () => boolean,
): { refresh(): void } {
  const tray = new Tray(nativeImage.createEmpty()); // no icon yet: the title is the menu bar item
  tray.setTitle("Д");
  tray.setToolTip("Джура");
  const refresh = () =>
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: "Show", click: actions.show },
        {
          label: "Local Bot API server",
          type: "checkbox",
          checked: isLocal(),
          click: (item) => {
            actions.toggleLocal(item.checked);
            // A cancelled switch leaves the setting as it was, so the checkbox goes back.
            refresh();
          },
        },
        { label: "Show log", click: actions.showLog },
        { label: "Change token", click: actions.changeToken },
        { label: "Restart bot", click: actions.restart },
        { type: "separator" },
        { label: "Quit", click: actions.quit },
      ]),
    );
  refresh();
  return { refresh };
}
