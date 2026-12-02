import { contextBridge, ipcRenderer } from "electron";
import { CHANNELS } from "../shared/channels";
import type { DzhuraApi, WindowEvent } from "../shared/types";

const api: DzhuraApi = {
  send: (m) => ipcRenderer.send(CHANNELS.send, m),
  dropFile: (path) => ipcRenderer.send(CHANNELS.dropFile, path),
  pickFile: () => ipcRenderer.send(CHANNELS.pickFile),
  openFile: (path, reveal) => ipcRenderer.send(CHANNELS.openFile, path, reveal),
  restart: () => ipcRenderer.send(CHANNELS.restart),
  onEvent: (fn) => {
    const listener = (_event: unknown, e: WindowEvent) => fn(e);
    ipcRenderer.on(CHANNELS.toWindow, listener);
    return () => {
      ipcRenderer.removeListener(CHANNELS.toWindow, listener);
    };
  },
};

contextBridge.exposeInMainWorld("dzhura", api);
