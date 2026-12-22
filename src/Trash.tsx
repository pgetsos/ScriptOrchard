import { id, type Project } from "../shared/model";
import type { Studio } from "./store";
import { ask, notify } from "./ui";

/** Move an outline item, entry, chat or snippet to the trash. */
export function discard(p: Project, target: string) {
  const groups: [string, string, { id: string; title: string }[]][] = [
    ["Chat", "", p.chats],
    ["Codex entry", "", p.entries],
    ["Snippet", "", p.snippets],
    ["Act", "", p.acts],
  ];
  for (const a of p.acts) {
    groups.push(["Chapter", a.id, a.chapters]);
    for (const c of a.chapters) groups.push(["Scene", c.id, c.scenes]);
  }
  for (const [kind, parent, items] of groups) {
    const index = items.findIndex((i) => i.id === target);
    if (index < 0) continue;
    const [item] = items.splice(index, 1);
    (p.trash ??= []).unshift({
      id: id(),
      kind,
      parent,
      index,
      item: item as NonNullable<Project["trash"]>[number]["item"],
    });
    return;
  }
}
export function Trash({ s }: { s: Studio }) {
  return (
    <details>
      <summary>Trash · {s.p.trash?.length || 0}</summary>
      <small>
        Restore a deleted outline item, entry, chat or snippet. If its parent is
        missing, the current act or chapter is used.
      </small>
      {s.p.trash?.map((t) => (
        <div key={t.id} className="flow">
          <strong>
            {t.kind} · {t.item.title || "Untitled"}
          </strong>
          <button
            onClick={() =>
              s.update((p) => {
                const group = (
                  {
                    Chat: p.chats,
                    Snippet: p.snippets,
                    "Codex entry": p.entries,
                    Act: p.acts,
                    Chapter: (
                      p.acts.find((a) => a.id === t.parent) || p.acts[s.row.ai]
                    ).chapters,
                    Scene: (
                      p.acts
                        .flatMap((a) => a.chapters)
                        .find((c) => c.id === t.parent) ||
                      p.acts[s.row.ai].chapters[s.row.ci]
                    ).scenes,
                  } as Record<string, { id: string }[]>
                )[t.kind];
                if (!group || group.some((x) => x.id === t.item.id)) {
                  notify("This item already exists.", { tone: "error" });
                  return;
                }
                group.splice(t.index, 0, t.item);
                p.trash = p.trash!.filter((x) => x.id !== t.id);
              })
            }
          >
            Recover
          </button>
          <button
            className="danger"
            onClick={async () => {
              if (
                await ask({
                  title: "Delete permanently?",
                  body: "This item is removed from the trash and can’t be recovered.",
                  confirm: "Delete permanently",
                  danger: true,
                })
              )
                s.update(
                  (p) => (p.trash = p.trash!.filter((x) => x.id !== t.id)),
                );
            }}
          >
            Purge
          </button>
        </div>
      ))}
    </details>
  );
}
