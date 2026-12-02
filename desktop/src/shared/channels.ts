/** The IPC channels between the window, the preload and main. */
export const CHANNELS = {
  toWindow: "bot:event",
  send: "app:send",
  pickFile: "app:pick-file",
  dropFile: "app:drop-file",
  openFile: "app:open-file",
  restart: "app:restart",
  ready: "app:ready",
  settings: "app:settings",
} as const;
