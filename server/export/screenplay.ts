import { inlineText, isNote, isRun, type Inline } from "../../shared/doc.ts";
import { sceneElements } from "../../shared/scenes.ts";
import {
  isHeading,
  sceneNumber,
  type Element,
  type Kind,
} from "../../shared/script.ts";
import { sceneNotes, sceneText } from "../../shared/text.ts";
import { lines as fieldLines, webLinks, type Edition } from "./edition.ts";
import { capitals } from "./language.ts";
import { Press, type Line, type Setting } from "./press.ts";

// A screenplay in the layout readers expect: 12-point Courier, six lines to an
// inch, and fixed places for names, directions and speech. A page is about a
// minute of film, so nothing here is a matter of taste.

const inch = 72,
  size = 12,
  lead = 12;
const top = inch,
  /** Where headings and action start, and how wide they are. */
  left = 1.5 * inch,
  full = 6 * inch;
type Place = { x: number; width: number };
const places = {
  action: { x: left, width: full },
  dialogue: { x: 2.5 * inch, width: 3.5 * inch },
  aside: { x: 3.1 * inch, width: 2.4 * inch },
  character: { x: 3.7 * inch, width: 3.8 * inch },
} satisfies Record<string, Place>;
/** Two people who speak at once stand side by side. */
const half = 2.85 * inch;
const beside = (from: number) => ({
  dialogue: { x: from, width: half },
  aside: { x: from + 0.35 * inch, width: half - 0.7 * inch },
  character: { x: from + 0.8 * inch, width: half - 0.8 * inch },
});
type Speech = {
  /** The name as it stands in the script, with "(V.O.)" and the like. */
  name: Inline[];
  dual: boolean;
  parts: Element[];
};
type Unit =
  | { type: "heading"; inline: Inline[]; number: string }
  | { type: "text"; kind: Kind; inline: Inline[] }
  | { type: "speech"; speech: Speech }
  | { type: "page" };
/** A line, the place it stands in, and what it is part of. */
type Row = { line: Line; place: Place; spoken: boolean; ends: boolean };

/** A heading apart from the number a writer gave it, as in "INT. HOUSE #12A#". */
function headingUnit(inline: Inline[]): Unit {
  const { text, number = "" } = sceneNumber(inlineText(inline, " "));
  return { type: "heading", inline: number ? [{ text }] : inline, number };
}
/** Puts names with what they say, and leaves out what is never printed. */
function units(elements: Element[]): Unit[] {
  const out: Unit[] = [];
  let speech: Speech | undefined;
  for (const element of elements) {
    const { inline, dual } = element;
    let { kind } = element;
    if (kind === "section" || kind === "synopsis" || kind === "note") continue;
    // A whole paragraph is no name and no heading, whatever its marks say.
    if (
      (kind === "character" || kind === "heading") &&
      inlineText(inline).length > 300
    )
      kind = "action";
    if (kind === "character") {
      speech = { name: inline, dual: !!dual, parts: [] };
      out.push({ type: "speech", speech });
      continue;
    }
    if (
      speech &&
      (kind === "dialogue" ||
        kind === "aside" ||
        (kind === "lyric" && !element.alone))
    ) {
      speech.parts.push(element);
      continue;
    }
    speech = undefined;
    if (kind === "page") out.push({ type: "page" });
    else if (kind === "heading") out.push(headingUnit(inline));
    else out.push({ type: "text", kind, inline });
  }
  return out;
}

/**
 * Courier Prime has Latin letters only. A script in Greek or Cyrillic would
 * mix two kinds of letters in every line, so it is set in one other font.
 */
function typeface(e: Edition) {
  let sample = "";
  for (const act of e.acts)
    for (const { chapter } of act.chapters)
      for (const scene of chapter.scenes)
        if (sample.length < 6000) sample += sceneText(scene).slice(0, 3000);
  const letters = sample.match(/\p{L}/gu)?.length ?? 0,
    latin = sample.match(/\p{Script=Latin}/gu)?.length ?? 0;
  return latin * 2 >= letters ? "mono" : "serif";
}

class Script {
  private e: Edition;
  readonly press: Press;
  private pages = 0;
  /** Lines used on this page. */
  private at = 0;
  private most: number;
  private scenes = 0;

  constructor(e: Edition, preview = 0) {
    this.e = e;
    this.press = new Press({
      page: e.options.page,
      base: typeface(e),
      language: e.language,
      title: e.title,
      author: e.author,
      date: e.date,
      preview,
    });
    this.most = Math.floor((this.press.height - 2 * inch) / lead);
  }
  private upper(inline: Inline[]): Inline[] {
    return inline.map((part) =>
      isRun(part)
        ? { ...part, text: capitals(part.text, this.e.language) }
        : part,
    );
  }
  private set(
    inline: Inline[],
    place: Place,
    more: Partial<Setting> = {},
  ): Line[] {
    // A screenplay has no footnotes.
    const words = inline.filter((part) => !isNote(part));
    return this.press.set(webLinks(words), {
      width: place.width,
      size,
      rtl: this.e.rtl,
      ...more,
    });
  }
  /** Draws on a line of the page. Right-to-left scripts are mirrored. */
  private draw(line: Line, { x, width }: Place, row: number) {
    this.press.draw(
      line,
      this.e.rtl ? this.press.width - x - width : x,
      top + row * lead + size * 0.75,
    );
  }
  private turn() {
    this.press.addPage();
    this.pages++;
    this.at = 0;
    if (this.pages < 2) return;
    const place = { x: left, width: full };
    const [line] = this.press.set([{ text: this.pages + "." }], {
      width: full,
      size,
      align: this.e.rtl ? "left" : "right",
    });
    this.draw(line, place, -3);
  }
  /** Lines left on this page after a gap above the next element. */
  private room(gap: number) {
    return this.most - this.at - (this.at ? gap : 0);
  }
  private print(lines: Line[], place: Place) {
    for (const line of lines) this.draw(line, place, this.at++);
  }

  private action(kind: Kind, inline: Inline[], gap = 1) {
    const { rtl } = this.e;
    let lines: Line[];
    if (kind === "transition")
      lines = this.set(this.upper(inline), places.action, {
        align: rtl ? "left" : "right",
      });
    else if (kind === "centered")
      lines = this.set(inline, places.action, { align: "center" });
    else
      lines = this.set(
        inline,
        places.action,
        kind === "lyric" ? { style: { italic: true } } : {},
      );
    while (lines.length) {
      const room = this.room(gap);
      if (lines.length <= room) {
        if (this.at) this.at += gap;
        this.print(lines, places.action);
        return;
      }
      // Two lines at least on both sides of the turn.
      const count = Math.min(room, lines.length - 2);
      if (count >= 2) {
        if (this.at) this.at += gap;
        this.print(lines.splice(0, count), places.action);
      }
      this.turn();
    }
  }

  private rows(parts: Element[], at: ReturnType<typeof beside>): Row[] {
    const out: Row[] = [];
    for (const { kind, inline } of parts) {
      const spoken = kind !== "aside";
      const place = spoken ? at.dialogue : at.aside;
      let text = inline;
      if (!spoken && !inlineText(inline).trim().startsWith("("))
        text = [{ text: "(" }, ...inline, { text: ")" }];
      const lines = this.set(
        text,
        place,
        kind === "lyric" ? { style: { italic: true } } : {},
      );
      for (const line of lines) {
        const words = line.atoms.map((atom) => atom.text).join("");
        out.push({
          line,
          place,
          spoken,
          ends: /[.!?…。！？;؟][”"’')\]]*$/.test(words),
        });
      }
    }
    return out;
  }
  /** How many rows of a speech can stay on this page, with "(MORE)" below. */
  private splitAt(rows: Row[], room: number) {
    const good = (count: number) => {
      if (!rows[count - 1].spoken) return false;
      let before = 0,
        after = 0;
      for (const [i, row] of rows.entries())
        if (row.spoken && i < count) before++;
        else if (row.spoken) after++;
      return before >= 2 && after >= 2;
    };
    const most = Math.min(room, rows.length - 1);
    let found = 0;
    for (let count = most; count > 0; count--) {
      if (!good(count)) continue;
      found ||= count;
      // The end of a sentence is worth up to two lines.
      if (rows[count - 1].ends) return count;
      if (found - count >= 2) break;
    }
    return found;
  }
  private speech({ name, parts }: Speech) {
    const cue = (inline: Inline[]) =>
      this.set(this.upper(inline), places.character);
    let head = cue(name),
      rows = this.rows(parts, places);
    const gap = 1;
    for (;;) {
      const room = this.room(gap);
      if (head.length + rows.length <= room) {
        if (this.at) this.at += gap;
        this.print(head, places.character);
        for (const row of rows) this.draw(row.line, row.place, this.at++);
        return;
      }
      let count = this.splitAt(rows, room - head.length - 1);
      if (!count) {
        if (this.at) {
          this.turn();
          continue;
        }
        // Longer than a page, with no good place to split.
        count = Math.max(1, room - head.length - 1);
      }
      if (this.at) this.at += gap;
      this.print(head, places.character);
      for (const row of rows.slice(0, count))
        this.draw(row.line, row.place, this.at++);
      rows = rows.slice(count);
      this.print(
        this.set([{ text: "(MORE)" }], places.character),
        places.character,
      );
      this.turn();
      head = cue(
        /\(CONT[’']?D\.?\)/i.test(inlineText(name))
          ? name
          : [...name, { text: " (CONT'D)" }],
      );
    }
  }
  /** Two speeches side by side, if they fit on one page. */
  private together(speeches: [Speech, Speech]) {
    const sides = speeches.map((speech, i) => {
      const at = beside(i ? left + full - half : left);
      return [
        ...this.set(this.upper(speech.name), at.character).map((line) => ({
          line,
          place: at.character,
        })),
        ...this.rows(speech.parts, at),
      ];
    });
    const tall = Math.max(sides[0].length, sides[1].length);
    if (tall > this.most) return false;
    if (tall > this.room(1)) this.turn();
    if (this.at) this.at++;
    for (const side of sides)
      side.forEach(({ line, place }, i) => this.draw(line, place, this.at + i));
    this.at += tall;
    return true;
  }

  /** The fewest lines of a unit that may stand at the end of a page. */
  private least(unit: Unit | undefined) {
    if (!unit || unit.type === "page") return 0;
    if (unit.type === "heading") return 3;
    if (unit.type === "text")
      return Math.min(2, this.set(unit.inline, places.action).length);
    const rows = this.rows(unit.speech.parts, places);
    const first = rows.findIndex((row) => row.spoken);
    // A name, any direction, two lines of speech and "(MORE)".
    return rows.length <= 3 ? 1 + rows.length : 4 + Math.max(0, first);
  }
  private heading(inline: Inline[], own: string, next: Unit | undefined) {
    this.scenes++;
    const lines = this.set(this.upper(inline), places.action);
    if (lines.length + 1 + this.least(next) > this.room(2)) this.turn();
    if (this.at) this.at += 2;
    const row = this.at;
    this.print(lines, places.action);
    if (this.e.options.numbers) {
      const text = [{ text: own || String(this.scenes) }];
      const { rtl } = this.e;
      const outer = { x: 0.75 * inch, width: 0.6 * inch },
        inner = { x: left + full + 0.1 * inch, width: 0.6 * inch };
      this.draw(
        this.press.set(text, {
          width: outer.width,
          size,
          align: rtl ? "right" : "left",
        })[0],
        outer,
        row,
      );
      this.draw(
        this.press.set(text, {
          width: inner.width,
          size,
          align: rtl ? "left" : "right",
        })[0],
        inner,
        row,
      );
    }
    return inlineText(inline, " ").trim();
  }

  private titlePage() {
    const { e, press } = this,
      { publishing, pages } = e;
    press.addPage();
    const wide = { x: left, width: full };
    let row = Math.floor(this.most * 0.3);
    const centred = (text: string, gap = 0) => {
      row += gap;
      for (const line of this.set([{ text }], wide, { align: "center" }))
        this.draw(line, wide, row++);
    };
    centred(capitals(e.title, e.language));
    if (e.author) {
      const credit = publishing.credit?.trim() || (e.words.by && "Written by");
      if (credit) centred(credit, 3);
      centred(e.author, credit ? 1 : 3);
    }
    for (const [i, text] of fieldLines(publishing.source).entries())
      centred(text, i ? 0 : 3);
    // How to reach the writer goes to the lower corner where reading starts.
    const contact = [
      ...fieldLines(publishing.contact),
      ...(pages.copyright.length ? ["", ...pages.copyright] : []),
    ].flatMap((text) => this.set([{ text }], { x: left, width: full * 0.62 }));
    const from = Math.max(row + 2, this.most - contact.length);
    contact
      .slice(0, Math.max(0, this.most - from))
      .forEach((line, i) =>
        this.draw(line, { x: left, width: full * 0.62 }, from + i),
      );
    const draft = publishing.draft?.trim();
    if (draft) {
      const place = { x: left + full * 0.64, width: full * 0.36 };
      const lines = this.set([{ text: draft }], place, {
        align: e.rtl ? "left" : "right",
      });
      lines.forEach((line, i) =>
        this.draw(line, place, this.most - lines.length + i),
      );
    }
  }

  /** Puts everything on its page. Returns what the writer should know. */
  layOut() {
    const { e } = this,
      { outline } = this.press.doc;
    this.titlePage();
    this.turn();
    for (const act of e.acts)
      for (const { chapter } of act.chapters)
        for (const scene of chapter.scenes) {
          const list = units(sceneElements(scene));
          const title = scene.title.replace(/\s+/g, " ").trim();
          // Fountain files keep the heading of a scene as its title.
          if (
            title &&
            list[0]?.type !== "heading" &&
            (list.length || isHeading(title))
          )
            list.unshift(headingUnit([{ text: title }]));
          for (let i = 0; i < list.length; i++) {
            const unit = list[i],
              next = list[i + 1];
            if (unit.type === "page") {
              if (this.at) this.turn();
            } else if (unit.type === "heading") {
              const name = this.heading(unit.inline, unit.number, next);
              if (name) outline.addItem(name.slice(0, 200));
            } else if (unit.type === "text")
              this.action(unit.kind, unit.inline);
            else if (
              next?.type === "speech" &&
              next.speech.dual &&
              this.together([unit.speech, next.speech])
            )
              i++;
            else this.speech(unit.speech);
          }
        }
    this.press.number(1);
    return [this.missing, this.press.notice].filter(Boolean).join(" ");
  }
  /** What a screenplay has no place for. */
  private get missing() {
    const scenes = this.e.acts
      .flatMap((act) => act.chapters)
      .flatMap(({ chapter }) => chapter.scenes);
    return [
      scenes.some((scene) => sceneNotes(scene).length) &&
        "Footnotes are not part of a screenplay, so they were left out.",
      scenes.some(({ html, body }) => html && /<img\s/i.test(body)) &&
        "Pictures are not part of a screenplay, so they were left out.",
    ]
      .filter(Boolean)
      .join(" ");
  }
}
export async function screenplayFile(e: Edition) {
  const script = new Script(e),
    notice = script.layOut();
  return { data: await script.press.end(), notice };
}
/** The first pages of the same file. */
export function screenplayPreview(e: Edition, pages: number) {
  const script = new Script(e, pages),
    notice = script.layOut();
  return { ...script.press.preview(), notice };
}
