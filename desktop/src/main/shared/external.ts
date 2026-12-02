const ALLOWED_EXTERNAL_PROTOCOLS = new Set(["https:", "mailto:", "tg:"]);

/** Links the app may hand to the system: web pages, mail and Telegram links, nothing that runs or reads files. */
export function isAllowedExternal(url: string): boolean {
  try {
    return ALLOWED_EXTERNAL_PROTOCOLS.has(new URL(url).protocol);
  } catch {
    return false; // not a URL, so not a link to open
  }
}
