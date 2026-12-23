import { DOMParser, type Element as Node } from "@xmldom/xmldom";
import { decodeText } from "../../shared/encodings.ts";
import { ImportError } from "./problem.ts";

// XML from other programs, read without the parts of it that let a small file
// become a huge one.

/** The text of an XML file, in the encoding it names. */
export function xmlText(file: Uint8Array) {
  const start = Buffer.from(file.subarray(0, 200)).toString("latin1"),
    named = /^<\?xml[^>]{0,120}encoding=["']([\w.:-]{1,40})["']/.exec(start);
  const text = decodeText(file);
  if (named && text?.encoding)
    try {
      return new TextDecoder(named[1]).decode(file);
    } catch {
      // An encoding nobody knows. The guess is as good as any.
    }
  return text?.text ?? "";
}

/** Deeper than any real file. Reading goes down one level at a time. */
const deepest = 60;
function tooDeep(root: Node) {
  let level: Node[] = [root];
  for (let depth = 0; level.length; depth++) {
    if (depth > deepest) return true;
    level = level.flatMap((element) => childrenOf(element));
  }
  return false;
}
/** The root of an XML file. Text is not repaired, as nobody would notice. */
export function parseXml(text: string, mostTags: number): Node {
  if (/<!(?:DOCTYPE|ENTITY)/i.test(text))
    throw new ImportError(
      "This file defines XML rules of its own, which no writing program does. It was not read.",
    );
  let tags = 0;
  for (let at = -1; (at = text.indexOf("<", at + 1)) >= 0;)
    if (++tags > mostTags)
      throw new ImportError(
        "This file has more parts than can be read at once. Split it and import the parts.",
      );
  let root: Node | null;
  try {
    root = new DOMParser({
      onError(level, message) {
        if (level !== "warning") throw Error(message);
      },
    }).parseFromString(text, "text/xml").documentElement;
  } catch {
    throw new ImportError("This file is damaged, so it can't be read.");
  }
  if (!root || tooDeep(root))
    throw new ImportError("This file is nested too deeply to be read.");
  return root;
}

export const attribute = (node: Node | undefined, name: string) =>
  node?.getAttribute(name) ?? "";
export function childrenOf(element: Node, name?: string): Node[] {
  const found: Node[] = [];
  // Walking from one to the next takes the same time for each.
  for (let x = element.firstChild; x; x = x.nextSibling)
    if (x.nodeType === 1 && (!name || x.nodeName === name))
      found.push(x as Node);
  return found;
}
export const childOf = (element: Node | undefined, ...path: string[]) =>
  path.reduce<Node | undefined>(
    (at, name) => at && childrenOf(at, name)[0],
    element,
  );
export type { Node };
