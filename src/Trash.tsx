import { recover, type Recovered } from "../shared/recover";
import type { Studio } from "./store";
import { ask, inOneLine, notify } from "./ui";
import { t } from "./i18n";

export { discard } from "../shared/trash";
/** What Recover did, in words. */
function outcome({ name, back, still, second, untied }: Recovered) {
  // Items without a title have a description in place of it.
  const told = (names: string[]) => inOneLine(names.map((x) => t(x)));
  if (!back)
    return t(
      "{name} is still in the project, so there is nothing to recover. Use Purge to remove it from the trash.",
      { name: t(name) },
    );
  return [
    t("Recovered {name}.", { name: t(name) }),
    still.length > 0 &&
      t("The project still has {names}, so that was not added again.", {
        names: told(still),
      }),
    second.length > 0 &&
      t(
        "Compare {names}: the text in the project changed since, so both versions are there now.",
        { names: told(second) },
      ),
    untied &&
      t(
        "Check the scene prerequisites. Some were left out, because scenes would have waited for each other.",
      ),
  ]
    .filter(Boolean)
    .join(" ");
}
export function Trash({ s }: { s: Studio }) {
  return (
    <details data-setting="trash">
      <summary>
        {t("Trash")} · {s.p.trash?.length || 0}
      </summary>
      <small>
        {t(
          "Restore a deleted outline item, entry, chat or snippet. If its parent is missing, the current act or chapter is used.",
        )}
      </small>
      {s.p.trash?.map((gone) => (
        <div key={gone.id} className="flow">
          <strong>
            {t(gone.kind)} · {gone.item.title || t("Untitled")}
          </strong>
          <button
            onClick={() => {
              let done: Recovered | undefined;
              s.undoable(
                () => outcome(done!),
                (p) => {
                  done = recover(p, gone.id, s.row.scene.id);
                },
              );
              if (!done?.back)
                notify(
                  done
                    ? outcome(done)
                    : t("This item can’t be recovered here."),
                  { tone: "error" },
                );
            }}
          >
            {t("Recover")}
          </button>
          <button
            className="danger"
            onClick={async () => {
              if (
                await ask({
                  title: t("Delete permanently?"),
                  body: t(
                    "This item is removed from the trash and can’t be recovered.",
                  ),
                  confirm: t("Delete permanently"),
                  danger: true,
                })
              )
                s.update(
                  (p) => (p.trash = p.trash!.filter((x) => x.id !== gone.id)),
                );
            }}
          >
            {t("Purge")}
          </button>
        </div>
      ))}
    </details>
  );
}
