/** A line that ends a sentence. */
const END = /[.!?…:;»"”)]$/;
/** A time in the summary: «[4:21](https://youtu.be/…)» for a video, a plain «[4:21]» for a recording. */
const TIME = /\s*\[(?:\d+:)?\d+:\d\d\](?:\([^)]*\))?/g;
/** A heading that starts with a time: «### [4:21](https://youtu.be/…) Title» or «### [4:21] Title», a section of the summary. */
const SECTION = /^#{1,6}\s+\[(?:\d+:)?\d+:\d\d\](?:\(|\s)/;

/** A section of the speech: its title and the index of its heading among the text's lines. */
export type SpeechSection = { title: string; line: number };

/**
 * A summary's markdown as the voice reads it: no source line, no «Зміст» («Contents») list, no links, times or
 * markup; and its sections, so the audio can say when each starts.
 */
export function speech(md: string): {
  text: string;
  sections: SpeechSection[];
} {
  const lines: string[] = [];
  const sections: SpeechSection[] = [];
  let contents = false;
  for (const raw of md.split("\n")) {
    if (/^#{1,6}\s/.test(raw))
      contents = /^#+\s+(?:Зміст|Contents)\s*$/.test(raw);
    if (contents) continue;
    // «Channel · https://youtu.be/…» under the title.
    if (raw.includes("https://youtu.be/") && !/^(?:- |#)/.test(raw)) continue;
    const line = raw
      .replace(TIME, "")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/^#+\s*|^\s*[-*]\s+/, "")
      .replace(/[*`]/g, "")
      .replace(/\s+([.,!?;:])/g, "$1")
      .trim();
    // At most one empty line in a row, none at the start.
    if (!line && (!lines.length || !lines.at(-1))) continue;
    if (line && SECTION.test(raw))
      sections.push({ title: line, line: lines.length });
    // A heading keeps no «.»: the voice then pauses longer after it (PAUSE_HEADING in tts/audio.py), so the sections
    // stand apart. A bullet without one gets it, so the voice pauses after it.
    const heading = /^#{1,6}\s/.test(raw);
    lines.push(line && !heading && !END.test(line) ? `${line}.` : line);
  }
  if (!lines.at(-1)) lines.pop();
  return { text: lines.join("\n"), sections };
}
