import { contextBridge, ipcRenderer } from "electron";
import { CHANNELS } from "../shared/channels";
import type { DzhuraApi, WindowEvent } from "../shared/types";

const api: DzhuraApi = {
  select: (hash) => ipcRenderer.send(CHANNELS.select, hash),
  restart: () => ipcRenderer.send(CHANNELS.restart),
  ready: () => ipcRenderer.send(CHANNELS.ready),
  onEvent: (fn) => {
    const listener = (_event: unknown, e: WindowEvent) => fn(e);
    ipcRenderer.on(CHANNELS.toWindow, listener);
    return () => {
      ipcRenderer.removeListener(CHANNELS.toWindow, listener);
    };
  },
};

contextBridge.exposeInMainWorld("dzhura", api);
