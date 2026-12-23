// Sentences to read aloud, and pieces of them short enough for every browser.

export type Part = { from: number; to: number };

const said = /[\p{L}\p{N}]/u;
// A full stop after one of these doesn't end a sentence.
const short =
  /(^|[\s("'“‘])(mr|mrs|ms|dr|st|prof|sr|jr|vs|etc|e\.g|i\.e|no|vol|\p{L})\.\s*$/iu;

function segments(text: string, language: string): Part[] {
  let cut: Intl.Segmenter;
  try {
    cut = new Intl.Segmenter(language || undefined, {
      granularity: "sentence",
    });
  } catch {
    // The language of a project can be anything that someone typed.
    cut = new Intl.Segmenter(undefined, { granularity: "sentence" });
  }
  return Array.from(cut.segment(text), ({ index, segment }) => ({
    from: index,
    to: index + segment.length,
  }));
}
/** The sentences of a paragraph, without the spaces around them. */
export function sentences(text: string, language = ""): Part[] {
  const list: Part[] = [];
  let open: Part | undefined;
  for (const { from, to } of segments(text, language)) {
    if (open) open.to = to;
    else open = { from, to };
    // Only the end is looked at, so a long paragraph takes no longer.
    const end = text.slice(Math.max(open.from, to - 12), to);
    // “Who?” he said: a small letter goes on with the sentence.
    const goesOn = /^\p{Ll}/u.test(text.slice(to, to + 2));
    if ((goesOn || short.test(end)) && !/\n\s*$/.test(end)) continue;
    list.push(open);
    open = undefined;
  }
  if (open) list.push(open);
  return list.flatMap(({ from, to }) => {
    const part = text.slice(from, to);
    if (!said.test(part)) return [];
    const start = from + part.length - part.trimStart().length;
    return { from: start, to: start + part.trim().length };
  });
}

// Chrome falls silent after about 15 seconds of one utterance. Slow speech has
// about 11 letters a second, and four Chinese or Japanese signs.
const most = 150;
const weight = (letter: string) => (letter >= "\u2e80" ? 3 : 1);
/** Cuts a sentence into pieces, after a comma or between words if it can. */
export function pieces(text: string): string[] {
  const list: string[] = [];
  let from = 0,
    size = 0,
    space = 0,
    pause = 0;
  const cut = (to: number) => {
    const piece = text.slice(from, to).trim();
    if (piece) list.push(piece);
    from = to;
    space = pause = 0;
  };
  for (let i = 0; i < text.length; i++) {
    size += weight(text[i]);
    if (size > most) {
      // Never between the halves of one sign.
      const here = /[\udc00-\udfff]/.test(text[i]) ? i - 1 : i;
      cut(pause || space || Math.max(here, from + 1));
      size = 0;
      for (let k = from; k <= i; k++) size += weight(text[k]);
    }
    if (/[,;:،؛、，；：—–]/.test(text[i])) pause = i + 1;
    else if (/\s/.test(text[i])) space = i + 1;
  }
  cut(text.length);
  return list;
}
