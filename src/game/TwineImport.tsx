import { useState } from "react";
import type { TwineStory } from "../../shared/engines/readTwine";
import { freshGame } from "../../shared/game";
import type { Studio } from "../store";
import { FilePicker } from "../ui";
import { useTask } from "../useTask";
import { Losses } from "./Losses";
import { useLanding } from "./useLanding";

const count = (n: number, one: string, many: string) =>
  n + " " + (n === 1 ? one : many);
/** Adds the passages of a Twine story as lines. */
export function TwineImport({ s }: { s: Studio }) {
  const [chosen, choose] = useState<{ name: string; bytes: Uint8Array }>(),
    [story, show] = useState<TwineStory>(),
    [speakers, setSpeakers] = useState(false);
  const { busy, error, run } = useTask();
  const viewer = s.user.role === "viewer";
  const place = useLanding<HTMLElement>(`${busy} ${!!story}`);
  async function read(bytes: Uint8Array, speakers: boolean) {
    const { readTwine } = await import("../../shared/engines/readTwine");
    show(readTwine(bytes, { speakers }));
  }
  const close = () => {
    choose(undefined);
    show(undefined);
    setSpeakers(false);
  };
  const choices = story?.lines.reduce((n, l) => n + l.choices.length, 0) ?? 0;
  return (
    <section ref={place} tabIndex={-1} aria-label="Import from Twine">
      <h2>Import from Twine</h2>
      <p>
        Passages become lines and links become choices. They are added to this
        game. Use a Twee file or the HTML file from Twine.
      </p>
      {!story && (
        <FilePicker
          label="Choose Twine story"
          accept=".twee,.tw,.txt,.html,.htm"
          disabled={busy || viewer}
          onFile={(file) =>
            run(async () => {
              const { largestStory } =
                await import("../../shared/engines/readTwine");
              if (file.size > largestStory)
                throw Error("Choose a file under 32 MiB.");
              const bytes = new Uint8Array(await file.arrayBuffer());
              await read(bytes, false);
              choose({ name: file.name, bytes });
            })
          }
        />
      )}
      {error && <p role="alert">{error}</p>}
      {story && chosen && (
        <div className="restore-game">
          <h3>{story.title || chosen.name}</h3>
          <p role="status">
            {count(story.lines.length, "line", "lines")} ·{" "}
            {count(choices, "choice", "choices")}
          </p>
          <Losses losses={story.losses} title="Check these" />
          {story.spoken > 0 && (
            <label className="check">
              <input
                type="checkbox"
                checked={speakers}
                disabled={busy}
                onChange={(e) => {
                  const on = e.target.checked;
                  setSpeakers(on);
                  void run(() => read(chosen.bytes, on));
                }}
              />
              Words before a colon are the speaker, in{" "}
              {count(story.spoken, "passage", "passages")}
            </label>
          )}
          <div className="flow">
            <button
              className="primary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const { addStory } =
                    await import("../../shared/engines/readTwine");
                  const { lines } = story;
                  s.undoable(
                    "Added " + count(lines.length, "line", "lines"),
                    (p) =>
                      addStory(
                        (p.game ??= freshGame()),
                        { lines },
                        s.row.scene.id,
                      ),
                  );
                  close();
                })
              }
            >
              Add {count(story.lines.length, "line", "lines")}
            </button>
            <button disabled={busy} onClick={close}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
