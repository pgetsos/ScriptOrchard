// What a project looks like to its readers, as text. Everybody with the same
// link or role gets the same, so each answer is prepared once for a version
// and not again for every one of them.

type Kept = { project: object; texts: Map<string, string>; size: number };

export function answers({ projects = 8, room = 16 * 1024 * 1024 } = {}) {
  const known = new Map<string, Kept>();
  /** The text for `key`, made only once while `project` is the newest. */
  return (book: string, project: object, key: string, make: () => string) => {
    let kept = known.get(book);
    if (kept?.project !== project)
      kept = { project, texts: new Map(), size: 0 };
    // The least recently used come first and are forgotten first.
    known.delete(book);
    known.set(book, kept);
    if (known.size > projects) known.delete(known.keys().next().value!);
    const { texts } = kept;
    const found = texts.get(key);
    if (found !== undefined) return found;
    const made = make();
    for (const [other, text] of texts) {
      if (kept.size + made.length <= room) break;
      texts.delete(other);
      kept.size -= text.length;
    }
    texts.set(key, made);
    kept.size += made.length;
    return made;
  };
}

/** Adds fields to an object that is text already. */
export const extend = (text: string, more: object) =>
  text.slice(0, -1) + "," + JSON.stringify(more).slice(1);
