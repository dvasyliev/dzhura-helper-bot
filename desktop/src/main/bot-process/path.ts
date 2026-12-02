const SYSTEM_PATH = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"];

/** PATH for the bot: the Node 24 folder first, then the folders of brew and uv tools (ffmpeg, uv), then the system ones. */
export function botPath(nodeDir: string, home: string, current = ""): string {
  return [
    nodeDir,
    "/opt/homebrew/bin",
    `${home}/.local/bin`,
    ...SYSTEM_PATH,
    ...(current ? [current] : []),
  ].join(":");
}
