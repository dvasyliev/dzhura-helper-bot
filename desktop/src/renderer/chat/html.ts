/** The tags the bot's Telegram HTML may use; anything else is shown as text. */
const ALLOWED_TAGS = new Set([
  "b",
  "strong",
  "i",
  "em",
  "u",
  "ins",
  "s",
  "strike",
  "del",
  "code",
  "pre",
  "blockquote",
  "br",
]);
const ALLOWED_LINK_PROTOCOLS = new Set(["https:", "mailto:", "tg:"]);
const SPOILER_CLASS = "tg-spoiler";

function isSpoiler(el: Element): boolean {
  const tag = el.tagName.toLowerCase();
  return (
    tag === "tg-spoiler" ||
    (tag === "span" && el.getAttribute("class") === SPOILER_CLASS)
  );
}

function isSafeLink(el: Element): boolean {
  const href = el.getAttribute("href");
  if (el.tagName.toLowerCase() !== "a" || !href) return false;
  try {
    return ALLOWED_LINK_PROTOCOLS.has(new URL(href).protocol);
  } catch {
    return false; // not an absolute URL, so not a link to open
  }
}

function copyChildren(from: Node, to: Node): void {
  for (const child of Array.from(from.childNodes)) copyNode(child, to);
}

/** Copies `node` into `into`: text and allow-listed elements as they are, any other element as its own source text. */
function copyNode(node: Node, into: Node): void {
  if (node.nodeType === Node.TEXT_NODE) {
    into.appendChild(document.createTextNode(node.nodeValue ?? ""));
    return;
  }
  if (!(node instanceof Element)) return; // comments and the like are dropped

  const tag = node.tagName.toLowerCase();
  let copy: HTMLElement;
  if (isSpoiler(node)) {
    copy = document.createElement("span");
    copy.className = SPOILER_CLASS;
    copy.setAttribute("role", "button"); // so the keyboard can reveal it
    copy.setAttribute("tabindex", "0");
  } else if (isSafeLink(node)) {
    copy = document.createElement("a");
    copy.setAttribute("href", node.getAttribute("href") ?? "");
  } else if (ALLOWED_TAGS.has(tag)) {
    copy = document.createElement(tag);
  } else {
    into.appendChild(document.createTextNode(node.outerHTML));
    return;
  }
  copyChildren(node, copy);
  into.appendChild(copy);
}

/**
 * The bot's Telegram HTML as DOM nodes: an allow-list of tags and links, everything else escaped as text.
 * Parsed by the platform's `DOMParser` into an inert document, so nothing runs while it is read.
 */
export function safeHtml(html: string): DocumentFragment {
  const parsed = new DOMParser().parseFromString(`<body>${html}`, "text/html");
  const fragment = document.createDocumentFragment();
  copyChildren(parsed.body, fragment);
  return fragment;
}

/** Opens a link in the system's browser or app: main's open handler checks the scheme and denies the window itself. */
export function openExternal(url: string): void {
  window.open(url, "_blank");
}

/**
 * A link in plain text: an allowed scheme at the start, after a space or an opening bracket (never inside a word), up to
 * the next space; a full stop or bracket at its end is the sentence's.
 */
const TEXT_LINK =
  /(?<=^|[\s([{])(?:https:\/\/|mailto:|tg:)[^\s<>]*[^\s<>.,;:!?'")\]]/g;

/** The owner's plain text cut into text and links (`href` set), for the window to show the links as links. */
export function linkParts(text: string): { text: string; href?: string }[] {
  const parts: { text: string; href?: string }[] = [];
  let last = 0;
  for (const match of text.matchAll(TEXT_LINK)) {
    if (match.index > last) parts.push({ text: text.slice(last, match.index) });
    parts.push({ text: match[0], href: match[0] });
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}

/** The text of the bot's HTML, with a line break for each <br>. */
export function htmlToText(html: string): string {
  const fragment = safeHtml(html);
  for (const br of Array.from(fragment.querySelectorAll("br"))) {
    br.replaceWith("\n");
  }
  return fragment.textContent ?? "";
}
