/** A line that ends a sentence; a heading or a bullet without it gets a «.», so the voice pauses after it. */
const END = /[.!?…:;»"”)]$/;
/** A heading that starts with a video time: «### [4:21](https://youtu.be/…) Title», a section of the summary. */
const SECTION = /^#{1,6}\s+\[(?:\d+:)?\d+:\d\d\]\(/;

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
      .replace(/\[(?:\d+:)?\d+:\d\d\]\([^)]*\)/g, "")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/^#+\s*|^\s*[-*]\s+/, "")
      .replace(/[*`]/g, "")
      .replace(/\s+([.,!?;:])/g, "$1")
      .trim();
    // At most one empty line in a row, none at the start.
    if (!line && (!lines.length || !lines.at(-1))) continue;
    if (line && SECTION.test(raw))
      sections.push({ title: line, line: lines.length });
    lines.push(line && !END.test(line) ? `${line}.` : line);
  }
  if (!lines.at(-1)) lines.pop();
  return { text: lines.join("\n"), sections };
}
