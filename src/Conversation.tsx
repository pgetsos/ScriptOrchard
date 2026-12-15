import { ArrowRight, Plus, SlidersHorizontal } from "lucide-react";
import { choice } from "../server/game";
import type { Game, Line } from "../server/model";
import { reply, turns } from "../server/conversations";
import type { Studio } from "./store";
import { Speaker } from "./GameTools";

export function Conversation({
  g,
  root,
  s,
  edit,
  inspect,
  title,
}: {
  g: Game;
  root: string;
  s: Studio;
  edit: (fn: (g: Game) => void) => void;
  inspect: (l: Line) => void;
  title: (id: string) => string;
}) {
  const rows = turns(g, root),
    numbers = new Map(rows.map((l, i) => [l.id, i + 1]));
  function focus(id: string, speaker = false) {
    requestAnimationFrame(() =>
      document.getElementById((speaker ? "who-" : "turn-") + id)?.focus(),
    );
  }
  function append(l: Line, branch?: string) {
    edit((game) => {
      const added = reply(game, l.id, branch);
      if (added) focus(added.id, !added.speaker);
    });
  }
  return (
    <div className="conversation">
      <small>
        {rows.length} {rows.length === 1 ? "turn" : "turns"} · Ctrl + Enter adds
        a reply at the end of a path.
      </small>
      {rows.map((l, i) => {
        function change(fn: (x: Line) => void) {
          edit((game) => {
            const live = game.lines.find((x) => x.id === l.id);
            if (live) fn(live);
          });
        }
        return (
          <fieldset key={l.id} disabled={s.user.role === "viewer"}>
            <legend>
              {i + 1} · {title(l.scene)}
            </legend>
            <div className="flow turn-speaker">
              <Speaker
                s={s}
                line={l}
                id={"who-" + l.id}
                label={"Speaker " + (i + 1)}
                hideLabel
                patch={(fields) =>
                  change((x) => {
                    Object.assign(x, fields);
                    if (!x.character) delete x.character;
                  })
                }
              />
              <button
                aria-label={"Inspect turn " + (i + 1)}
                onClick={() => inspect(l)}
              >
                <SlidersHorizontal />
                Inspect
              </button>
            </div>
            <textarea
              rows={2}
              id={"turn-" + l.id}
              aria-label={"Turn " + (i + 1)}
              placeholder="Write the next line…"
              value={l.text}
              onKeyDown={(e) => {
                if (
                  (e.ctrlKey || e.metaKey) &&
                  e.key === "Enter" &&
                  !l.choices.length
                ) {
                  e.preventDefault();
                  append(l);
                }
              }}
              onChange={(e) => change((x) => (x.text = e.target.value))}
            />
            {l.choices.map((c, j) => (
              <div className="flow" key={c.id}>
                <input
                  aria-label={"Turn " + (i + 1) + " answer " + (j + 1)}
                  value={c.text}
                  placeholder="Player response"
                  onChange={(e) =>
                    change((x) => {
                      const edge = x.choices.find((y) => y.id === c.id);
                      if (edge) edge.text = e.target.value;
                    })
                  }
                />
                {c.target ? (
                  <button
                    disabled={!numbers.has(c.target)}
                    onClick={() => focus(c.target)}
                  >
                    <ArrowRight />
                    {numbers.has(c.target)
                      ? "Turn " + numbers.get(c.target)
                      : "Missing turn"}
                  </button>
                ) : (
                  <button
                    aria-label={"Reply to " + (i + 1) + "." + (j + 1)}
                    onClick={() => append(l, c.id)}
                  >
                    <Plus />
                    Reply
                  </button>
                )}
              </div>
            ))}
            <div className="flow">
              {!l.choices.length && (
                <button className="game-outline" onClick={() => append(l)}>
                  <Plus />
                  Next turn
                </button>
              )}
              <button onClick={() => change((x) => x.choices.push(choice()))}>
                <Plus />
                Add answer
              </button>
            </div>
          </fieldset>
        );
      })}
    </div>
  );
}
