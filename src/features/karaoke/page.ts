import { readFile } from "node:fs/promises";
import { coverUrl } from "../../lib/library/contents.ts";
import { versionTitle, type Song } from "../../lib/library/karaoke.ts";

/**
 * The karaoke page on Bunny: every song uploaded to Bunny Stream, with its cover and a button per version that opens
 * the player full screen. Search by name. The song list is JSON inside the page; the page's script draws it.
 */

type Shown = { name: string; cover: string; karaoke?: string; vocals?: string };

/** The Bunny play page's player, to put in the page: …/play/<library>/<video> → …/embed/<library>/<video>. */
const embed = (play: string) => play.replace("/play/", "/embed/");

/**
 * The site's files: index.html and the cover of each song that has a poster (`covers/<id>.jpg`). `links`: the Bunny
 * play page of each upload by title; a song with no version on Bunny is left out.
 */
export async function pageFiles(
  all: Song[],
  links: Record<string, string>,
  read: (file: string) => Promise<Uint8Array> = readFile,
): Promise<Record<string, string | Uint8Array>> {
  const files: Record<string, string | Uint8Array> = {};
  const shown: Shown[] = [];
  for (const song of all) {
    const karaoke = links[versionTitle(song, "music")];
    const vocals = links[versionTitle(song, "vocals")];
    if (!karaoke && !vocals) continue;
    let cover = coverUrl(song.id);
    if (song.poster) {
      cover = `covers/${song.id}.jpg`;
      files[cover] = await read(song.poster.file);
    }
    shown.push({
      name: song.name,
      cover,
      ...(karaoke && { karaoke: embed(karaoke) }),
      ...(vocals && { vocals: embed(vocals) }),
    });
  }
  shown.sort((a, b) => a.name.localeCompare(b.name, "uk"));
  // «<» as <: a name can't close the script it sits in.
  const data = JSON.stringify(shown).replaceAll("<", "\\u003c");
  files["index.html"] = PAGE.replace("{{songs}}", () => data);
  return files;
}

const PAGE = `<!doctype html>
<html lang="uk">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Караоке</title>
<style>
  :root { color-scheme: dark; --bg: #111318; --card: #1b1e26; --text: #eef0f4; --muted: #9aa1ad; --accent: #ff7a45; }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--text); font: 16px/1.4 system-ui, -apple-system, sans-serif; }
  header { position: sticky; top: 0; z-index: 1; display: flex; flex-wrap: wrap; gap: 12px; align-items: center;
    padding: 16px clamp(16px, 4vw, 40px); background: rgba(17, 19, 24, .92); backdrop-filter: blur(8px); }
  h1 { margin: 0; font-size: 24px; }
  #count { color: var(--muted); }
  #search { flex: 1 1 240px; min-width: 0; padding: 10px 14px; border: 1px solid #2c313c; border-radius: 10px;
    background: var(--card); color: var(--text); font-size: 16px; }
  main { display: grid; gap: 16px; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
    padding: 8px clamp(16px, 4vw, 40px) 40px; }
  @media (max-width: 600px) { main { grid-template-columns: repeat(2, 1fr); gap: 10px; } }
  .song { background: var(--card); border-radius: 14px; overflow: hidden; display: flex; flex-direction: column; }
  .song img { width: 100%; aspect-ratio: 16 / 9; object-fit: cover; background: #000; display: block; }
  .song h2 { margin: 0; padding: 10px 10px 2px; font-size: 13px; font-weight: 600; }
  .buttons { display: flex; gap: 6px; padding: 8px 10px 10px; margin-top: auto; }
  .buttons button { flex: 1; padding: 6px 4px; border: 0; border-radius: 8px; background: #2a2f3a; color: var(--text);
    font-size: 12px; cursor: pointer; }
  .buttons button:hover, .buttons button:focus-visible { background: var(--accent); color: #111; }
  #empty { color: var(--muted); padding: 0 clamp(16px, 4vw, 40px); }
  #player { position: fixed; inset: 0; z-index: 2; background: #000; }
  #player iframe { width: 100%; height: 100%; border: 0; }
  #close { position: absolute; top: 12px; right: 12px; z-index: 1; width: 44px; height: 44px; border: 0;
    border-radius: 50%; background: rgba(0, 0, 0, .6); color: #fff; font-size: 24px; cursor: pointer; }
  [hidden] { display: none !important; }
</style>
</head>
<body>
<header>
  <h1>🎤 Караоке</h1>
  <span id="count"></span>
  <input id="search" type="search" placeholder="Пошук пісні" autocomplete="off">
</header>
<main id="songs-list"></main>
<p id="empty" hidden>Нічого не знайдено.</p>
<div id="player" hidden>
  <button id="close" aria-label="Закрити">×</button>
  <iframe allow="autoplay; fullscreen; picture-in-picture; encrypted-media" allowfullscreen></iframe>
</div>
<script id="songs" type="application/json">{{songs}}</script>
<script>
  const songs = JSON.parse(document.getElementById("songs").textContent);
  const list = document.getElementById("songs-list");
  const search = document.getElementById("search");
  const player = document.getElementById("player");
  const frame = player.querySelector("iframe");

  function open(url) {
    frame.src = url + "?autoplay=true&preload=true";
    player.hidden = false;
    player.requestFullscreen?.().catch(() => {}); // the player still fills the window without it
  }
  function close() {
    frame.src = "about:blank";
    player.hidden = true;
    if (document.fullscreenElement) document.exitFullscreen();
  }
  document.getElementById("close").onclick = close;
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !player.hidden) close(); });

  function card(song) {
    const el = document.createElement("article");
    el.className = "song";
    const img = document.createElement("img");
    img.src = song.cover;
    img.alt = "";
    img.loading = "lazy";
    const title = document.createElement("h2");
    title.textContent = song.name;
    const buttons = document.createElement("div");
    buttons.className = "buttons";
    for (const [key, label] of [["karaoke", "🎵 Karaoke"], ["vocals", "🎤 Vocals"]]) {
      if (!song[key]) continue;
      const button = document.createElement("button");
      button.textContent = label;
      button.onclick = () => open(song[key]);
      buttons.append(button);
    }
    el.append(img, title, buttons);
    return el;
  }

  function draw() {
    const query = search.value.trim().toLowerCase();
    const found = songs.filter((s) => s.name.toLowerCase().includes(query));
    list.replaceChildren(...found.map(card));
    document.getElementById("empty").hidden = found.length > 0;
    const word = { one: "пісня", few: "пісні" }[new Intl.PluralRules("uk").select(songs.length)] ?? "пісень";
    document.getElementById("count").textContent = songs.length + " " + word;
  }
  search.oninput = draw;
  draw();
</script>
</body>
</html>
`;
