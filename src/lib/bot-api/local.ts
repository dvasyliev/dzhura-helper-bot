let local = false;

/** Whether the bot runs on the local Bot API server (no 20 MB download limit): set once by the entry. */
export function setLocalApi(on: boolean): void {
  local = on;
}

export function localApi(): boolean {
  return local;
}
