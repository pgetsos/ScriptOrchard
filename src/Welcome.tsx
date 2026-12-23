import { useEffect, useEffectEvent, useState } from "react";
import { BookOpen, ChevronRight, Clapperboard, Gamepad2 } from "lucide-react";
import { presets, type Preset } from "../shared/presets";
import { sceneText } from "../shared/text";
import { saveAndLeave } from "./leaving";
import { projectAddress } from "./route";
import { Brand } from "./SignIn";
import { api, saveTools, useSaveStatus, type Studio } from "./store";
import { notify } from "./ui";

export function SampleOffer({ s }: { s: Studio }) {
  const [offer, setOffer] = useState(false);
  const [busy, wait] = useState(false);
  const { p, rows } = s;
  const pristine =
    s.user.role === "owner" &&
    p.title === "Untitled project" &&
    !p.entries.length &&
    rows.length === 1 &&
    !sceneText(rows[0].scene).trim();
  const look = useEffectEvent(() => {
    if (!pristine || localStorage.getItem("sample-offer")) return;
    api<unknown[]>("projects")
      .then((list) => setOffer(list.length === 1))
      .catch(() => {});
  });
  useEffect(() => look(), []);
  // Retire the offer at the first keystroke. Waiting for the text to be
  // saved would remove it during a later click, moving the page under the
  // pointer so the click lands somewhere else.
  const started = useSaveStatus(s) === "Editing…";
  useEffect(() => {
    if (!offer || !started) return;
    localStorage.setItem("sample-offer", "started");
    setOffer(false);
  }, [offer, started]);
  if (!offer || !pristine) return null;
  const dismiss = () => {
    localStorage.setItem("sample-offer", "dismissed");
    setOffer(false);
  };
  return (
    <section className="sample-offer" aria-label="Sample project">
      <p>
        <strong>New here?</strong> Open <em>The Lantern Tide</em>, a short
        sample with linked Codex entries
        {s.gameTools && " and a branching conversation"}. It is created as a
        separate project, so this one stays empty.
      </p>
      <button
        className="primary"
        disabled={busy}
        onClick={async () => {
          wait(true);
          try {
            await saveAndLeave(s);
            const { id } = await api("projects", "POST", { sample: true });
            localStorage.setItem("sample-offer", "opened");
            location.assign(projectAddress(id));
          } catch (e: any) {
            notify(e.message, { tone: "error" });
            wait(false);
          }
        }}
      >
        Open sample project
      </button>
      <button onClick={dismiss}>Not now</button>
    </section>
  );
}
export function WritingChoice({
  choose,
}: {
  choose: (preset: Preset) => void;
}) {
  const [busy, wait] = useState(false),
    [error, fail] = useState("");
  async function select(value: Preset) {
    if (busy) return;
    wait(true);
    try {
      await saveTools(value);
      choose(value);
    } catch {
      fail("Could not save your choice. Check your connection and try again.");
      wait(false);
    }
  }
  return (
    <main className="login tool-choice">
      <section aria-labelledby="writing-choice">
        <Brand />
        <h1 id="writing-choice">What do you write?</h1>
        <p>
          Choose the tools you want to see. You can change this anytime in{" "}
          <strong>Settings → Appearance</strong>.
        </p>
        <div className="tool-options">
          {(Object.keys(presets) as Preset[]).map((choice) => {
            const { name: title, description: detail } = presets[choice];
            const Icon = {
              writing: BookOpen,
              screen: Clapperboard,
              all: Gamepad2,
            }[choice];
            return (
              <button
                key={title}
                data-choice={choice}
                disabled={busy}
                onClick={() => select(choice)}
              >
                <Icon aria-hidden="true" />
                <span>
                  <strong>{title}</strong>
                  {detail}
                </span>
                <ChevronRight aria-hidden="true" />
              </button>
            );
          })}
        </div>
        {error && <p role="alert">{error}</p>}
        <small>
          This choice applies to your account across all projects. Your work and
          other writers’ settings stay unchanged.
        </small>
      </section>
    </main>
  );
}
