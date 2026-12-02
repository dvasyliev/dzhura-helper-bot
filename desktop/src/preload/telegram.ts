/**
 * Telegram Web A limited to Джура's chats: its own chat list, profile panel, header actions and most menu items are
 * hidden, and the group's topics are read-only. Inserted before the first paint, so nothing flashes.
 */
import { webFrame } from "electron";

webFrame.insertCSS(`
  /* Telegram's chat list: the app's sidebar replaces it. */
  #LeftColumn { width: 0 !important; min-width: 0 !important; max-width: 0 !important; overflow: hidden !important; visibility: hidden !important; padding: 0 !important; margin: 0 !important; }
  #Main { --left-column-width: 0px !important; }
  /* The loader that shows the chat list for a moment while a chat opens. */
  .wallpaper-snapshot + div { display: none !important; }
  /* No profile panel: the chat's name, avatars and sender names open nothing. */
  .MiddleHeader .chat-info-wrapper, .MiddleHeader .back-button, .Message .Avatar, .message-title-name { pointer-events: none !important; }
  .MiddleHeader .back-button { visibility: hidden !important; }
  #RightColumn-wrapper, #RightColumn { display: none !important; }
  /* No search, calls or ⋮ menu, and no unpinning. */
  .MiddleHeader .HeaderActions { display: none !important; }
  .HeaderPinnedMessageWrapper .Button { display: none !important; }
  /* A message's menu: Copy and Download only; no reactions, no forwarding. */
  .MessageContextMenu .MenuItem:not(:has(.icon-copy)):not(:has(.icon-download)), .MessageContextMenu .ReactionSelector, .MessageContextMenu .menu-divider,
  .message-action-button, .Message .Button[aria-label="Forward"] { display: none !important; }
  .MessageContextMenu:not(:has(.icon-copy)):not(:has(.icon-download)) { display: none !important; }
  /* The audio player in the header: no Add to Profile, playlist or playback order. */
  :has(> .Button > .icon-skip-next) .Button:has(.icon-add-music, .icon-remove-music, .icon-list, .icon-order) { display: none !important; }
  /* The composer: no emoji, voice, AI or formatting buttons; suggestions only for bot commands. */
  .symbol-menu-button, .symbol-menu-trigger, .main-button.record, .ai-composer-button, .rich-editor-button { display: none !important; }
  .composer-tooltip:not(:has(.BotCommand)) { display: none !important; }
  /* Attach: only Photo or Video, and File. */
  .AttachMenu--menu .MenuItem:not(:has(.icon-media)):not(:has(.icon-document)) { display: none !important; }
  /* The library group is read-only. */
  html[data-dz-group] .Composer, html[data-dz-group] .middle-column-footer { display: none !important; }
`);

// Read now: Web A clears the hash as it starts.
let chat = location.hash.slice(1);

/** Marks the page while a group topic is open (its id starts with -100), for the read-only rule above. */
function markGroup(): void {
  chat = location.hash.slice(1) || chat;
  // An attribute, not a class: Web A overwrites the root's classes. The root can be missing this early.
  document.documentElement?.toggleAttribute(
    "data-dz-group",
    chat.startsWith("-100"),
  );
}

markGroup();
window.addEventListener("hashchange", markGroup);
window.addEventListener("DOMContentLoaded", markGroup);

const inGroup = () => document.documentElement.hasAttribute("data-dz-group");

// No file drops into a topic.
for (const type of ["dragenter", "dragover", "drop"])
  window.addEventListener(
    type,
    (event) => {
      if (!inGroup()) return;
      event.preventDefault();
      event.stopPropagation();
    },
    true,
  );

// A double click on a message would start a reply; one on a video still goes fullscreen.
window.addEventListener(
  "dblclick",
  (event) => {
    const target = event.target as Element;
    if (target.closest?.(".Message") && !target.closest("video"))
      event.stopPropagation();
  },
  true,
);
