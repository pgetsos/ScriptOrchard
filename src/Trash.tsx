import type { Studio } from "./store";
import { ask, notify } from "./ui";

export { discard } from "../shared/trash";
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
