/** The IPC channels between the sidebar, the preload and main. */
export const CHANNELS = {
  toWindow: "app:event",
  select: "app:select",
  restart: "app:restart",
  ready: "app:ready",
  tokenStatus: "token:status",
  tokenSave: "token:save",
} as const;
