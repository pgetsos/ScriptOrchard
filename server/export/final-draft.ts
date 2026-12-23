import { escapeXml, inlineText, isRun, type Inline } from "../../shared/doc.ts";
import { sceneElements } from "../../shared/scenes.ts";
import {
  isHeading,
  sceneNumber,
  type Element,
  type Kind,
} from "../../shared/script.ts";
import type { Scene } from "../../shared/model.ts";
import { lines, notInScripts, type Edition } from "./edition.ts";
import { capitals } from "./language.ts";

// A Final Draft script (.fdx): XML with one paragraph for each element. Only
// types that every script template has are used, so nothing needs a template.

const types: Partial<Record<Kind, string>> = {
  heading: "Scene Heading",
  character: "Character",
  aside: "Parenthetical",
  dialogue: "Dialogue",
  transition: "Transition",
};
const attributes = (list: Record<string, string | undefined>) =>
  Object.entries(list)
    .filter(([, value]) => value)
    .map(([name, value]) => ` ${name}="${escapeXml(value!)}"`)
    .join("");
/** Runs with their style. A break inside a line is a line end in the text. */
function texts(inline: Inline[], italic = false) {
  const out: string[] = [];
  for (const part of inline) {
    if (!isRun(part)) {
      if ("br" in part) out.push("<Text>\n</Text>");
      continue;
    }
    const style = [
      part.bold && "Bold",
      (part.italic || italic) && "Italic",
      part.underline && "Underline",
      part.strike && "Strikeout",
    ].filter(Boolean);
    out.push(
      `<Text${attributes({ Style: style.join("+") })}>${escapeXml(part.text)}</Text>`,
    );
  }
  return out.join("") || "<Text></Text>";
}
const paragraph = (
  type: string,
  inline: Inline[],
  more: Record<string, string | undefined> = {},
  inside = "",
  italic = false,
) =>
  `<Paragraph${attributes({ Type: type, ...more })}>${inside}${texts(inline, italic)}</Paragraph>`;
const plain = (text: string): Inline[] => [{ text }];
/** A comment stands in the first paragraph of its scene, with its quotation. */
type Comment = NonNullable<Scene["comments"]>[number];
const note = ({ author, quote, body }: Comment) =>
  `<ScriptNote${attributes({ WriterName: author })}>` +
  [quote && "“" + quote + "”", ...lines(body)]
    .filter(Boolean)
    .map(
      (line) =>
        `<Paragraph><Text>${escapeXml(line as string)}</Text></Paragraph>`,
    )
    .join("") +
  "</ScriptNote>";

function titlePage(e: Edition) {
  const { publishing } = e;
  const out: string[] = [];
  const row = (text: string, Alignment: string) =>
    out.push(
      `<Paragraph${attributes({ Alignment })}><Text>${escapeXml(text)}</Text></Paragraph>`,
    );
  const gap = (n = 1) => {
    for (; n > 0; n--) row("", "Center");
  };
  gap(14);
  row(capitals(e.title, e.language), "Center");
  if (e.author) {
    gap(2);
    row(
      publishing.credit?.trim() || (e.words.by && "Written by") || "by",
      "Center",
    );
    gap();
    row(e.author, "Center");
  }
  const source = lines(publishing.source);
  if (source.length) gap(2);
  for (const text of source) row(text, "Center");
  gap(14);
  const draft = publishing.draft?.trim();
  if (draft) row(draft, "Right");
  for (const text of [...lines(publishing.contact), ...e.pages.copyright])
    row(text, "Left");
  return `<TitlePage><Content>${out.join("\n")}</Content></TitlePage>`;
}

export function finalDraftFile(e: Edition) {
  const out: string[] = [];
  const { numbers, comments } = e.options;
  let count = 0,
    turn = false;
  for (const act of e.acts)
    for (const { chapter } of act.chapters)
      for (const scene of chapter.scenes) {
        const elements = sceneElements(scene).flatMap((e): Element[] =>
          // Neither is printed. A whole paragraph is no name and no heading.
          ["section", "synopsis", "note"].includes(e.kind)
            ? []
            : (e.kind === "character" || e.kind === "heading") &&
                inlineText(e.inline).length > 300
              ? [{ kind: "action", inline: e.inline }]
              : [e],
        );
        const title = scene.title.replace(/\s+/g, " ").trim();
        // Fountain files keep the heading of a scene as its title.
        const own = elements[0]?.kind === "heading";
        if (title && !own && (elements.length || isHeading(title)))
          elements.unshift({ kind: "heading", inline: plain(title) });
        let inside = comments ? (scene.comments ?? []).map(note).join("") : "";
        const write = (element: Element) => {
          const { kind, inline } = element;
          const more = { StartsNewPage: turn ? "Yes" : undefined };
          turn = false;
          const add = (
            type: string,
            words: Inline[],
            extra = {},
            italic = false,
          ) => {
            const text = paragraph(
              type,
              words,
              { ...more, ...extra },
              inside,
              italic,
            );
            inside = "";
            return text;
          };
          if (kind === "heading") {
            count++;
            const { text, number } = sceneNumber(inlineText(inline, " "));
            return add("Scene Heading", plain(capitals(text, e.language)), {
              Number: number ?? (numbers ? String(count) : undefined),
            });
          }
          if (kind === "aside" && !inlineText(inline).trim().startsWith("("))
            return add("Parenthetical", [
              { text: "(" },
              ...inline,
              { text: ")" },
            ]);
          if (kind === "lyric")
            return add(element.alone ? "Action" : "Dialogue", inline, {}, true);
          if (kind === "centered")
            return add("Action", inline, { Alignment: "Center" });
          const loud = kind === "character" || kind === "transition";
          return add(
            types[kind] ?? "Action",
            loud
              ? inline.map((part) =>
                  isRun(part)
                    ? { ...part, text: capitals(part.text, e.language) }
                    : part,
                )
              : inline,
          );
        };
        const speechAt = (from: number) => {
          let end = from + 1;
          while (
            end < elements.length &&
            (elements[end].kind === "dialogue" ||
              elements[end].kind === "aside" ||
              (elements[end].kind === "lyric" && !elements[end].alone))
          )
            end++;
          return end;
        };
        for (let i = 0; i < elements.length;) {
          const element = elements[i];
          if (element.kind === "page") {
            turn = true;
            i++;
            continue;
          }
          if (element.kind === "character") {
            const middle = speechAt(i),
              second = elements[middle];
            if (second?.kind === "character" && second.dual) {
              const end = speechAt(middle);
              out.push(
                "<Paragraph><DualDialogue>" +
                  elements.slice(i, end).map(write).join("\n") +
                  "</DualDialogue></Paragraph>",
              );
              i = end;
              continue;
            }
          }
          out.push(write(element));
          i++;
        }
        // A scene without a line still has something to say about it.
        if (inside) out.push(paragraph("Action", [], {}, inside));
      }
  const data = Buffer.from(
    '<?xml version="1.0" encoding="UTF-8" standalone="no" ?>\n' +
      '<FinalDraft DocumentType="Script" Template="No" Version="1">\n<Content>\n' +
      out.join("\n") +
      "\n</Content>\n" +
      titlePage(e) +
      "\n</FinalDraft>\n",
  );
  const named = e.acts.some(
    (act) => act.name || act.chapters.some((c) => c.chapter.title.trim()),
  );
  return {
    data,
    notice: [
      named &&
        "Final Draft has scenes only, so the names of acts and chapters are not in this file.",
      notInScripts(e),
    ]
      .filter(Boolean)
      .join(" "),
  };
}
