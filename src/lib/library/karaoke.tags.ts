/** A song's group in the karaoke topic; Russian and every language but Ukrainian and English go to Other. */
export type Language = "uk" | "en" | "other";

/** The groups' headers, in the order the topic shows them. */
export const LANGUAGES: { language: Language; title: string }[] = [
  { language: "uk", title: "🇺🇦 <b>Ukrainian</b>" },
  { language: "en", title: "🇬🇧 <b>English</b>" },
  { language: "other", title: "🌍 <b>Other</b>" },
];

/** The language of a song's lyrics, by its letters: Whisper's guess mixes up Ukrainian and Russian. */
export function songLanguage(text: string): Language {
  const lower = text.toLowerCase();
  if (/[іїєґ]/.test(lower)) return "uk";
  if (/[ыэъё]/.test(lower)) return "other";
  if (/[ąćęłńśźżäöüßàâçéèêëîïôûùÿñ]/.test(lower)) return "other";
  const latin = lower.match(/[a-z]/g)?.length ?? 0;
  const cyrillic = lower.match(/[а-я]/g)?.length ?? 0;
  return latin > cyrillic ? "en" : "other";
}

/** «A feat. B, C & D» → each performer's name. */
export function artistNames(artist: string): string[] {
  return artist
    .split(/\s*(?:,|&|\bfeat\.|\bft\.)\s*/i)
    .map((name) => name.trim())
    .filter(Boolean);
}

/** «Jerry Heil» → «#JerryHeil»: a hashtag keeps only letters, digits and _; none when no letter is left. */
export function hashtag(name: string): string | undefined {
  const tag = name.replace(/[^\p{L}\p{N}_]/gu, "");
  return /\p{L}/u.test(tag) ? `#${tag}` : undefined;
}
