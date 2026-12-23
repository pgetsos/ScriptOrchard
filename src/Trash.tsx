import { recover, type Recovered } from "../shared/recover";
import type { Studio } from "./store";
import { ask, inOneLine, notify } from "./ui";

export { discard } from "../shared/trash";
/** What Recover did, in words. */
function outcome({ name, back, still, second, untied }: Recovered) {
  if (!back)
    return `${name} is still in the project, so there is nothing to recover. Use Purge to remove it from the trash.`;
  return [
    `Recovered ${name}.`,
    still.length > 0 &&
      `The project still has ${inOneLine(still)}, so that was not added again.`,
    second.length > 0 &&
      `Compare ${inOneLine(second)}: the text in the project changed since, so both versions are there now.`,
    untied &&
      "Check the scene prerequisites. Some were left out, because scenes would have waited for each other.",
  ]
    .filter(Boolean)
    .join(" ");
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
            onClick={() => {
              let done: Recovered | undefined;
              s.undoable(
                () => outcome(done!),
                (p) => {
                  done = recover(p, t.id, s.row.scene.id);
                },
              );
              if (!done?.back)
                notify(
                  done ? outcome(done) : "This item can’t be recovered here.",
                  { tone: "error" },
                );
            }}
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
