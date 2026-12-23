import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDownToLine, Clapperboard, UserRound } from "lucide-react";
import { estimateShot } from "../shared/storyboard";
import { speakerLine, type parseScript } from "../shared/screenplay";
import { plural, t } from "./i18n";

type Parsed = ReturnType<typeof parseScript>;
// i18n: label
const commands = [
  { code: "SCENE", label: "Location" },
  { code: "ENTER", label: "Entrance" },
  { code: "ACTION", label: "Movement" },
  { code: "CAMERA", label: "Camera" },
  { code: "ANIMATION", label: "Animation" },
  { code: "MUSIC", label: "Music" },
  { code: "SFX", label: "Sound" },
  { code: "WAIT", label: "Wait" },
  { code: "TRANSITION", label: "Transition" },
  { code: "NARRATE", label: "Narration" },
];

export function ScreenplayDesk({
  text,
  parsed,
  speakers,
  change,
  children,
  viewer,
}: {
  text: string;
  parsed: Parsed;
  speakers: string[];
  change: (value: string) => void;
  children: ReactNode;
  viewer: boolean;
}) {
  const draft = useRef<HTMLTextAreaElement>(null);
  const preview = useRef<HTMLOListElement>(null);
  const mirror = useRef<HTMLDivElement>(null);
  const [selected, select] = useState(0);
  const [emotion, setEmotion] = useState("");
  const [speaker, setSpeaker] = useState("");
  const [linked, link] = useState(true);
  const [cue, setCue] = useState("CAMERA");
  const [value, setValue] = useState("");
  const sourceRows = text.split("\n");
  const lastScroll = useRef(new WeakMap<HTMLElement, number>());
  // Where to put the caret once an inserted line is on screen.
  const caret = useRef<{ at: number; text: string } | null>(null);
  useLayoutEffect(() => {
    const pending = caret.current,
      field = draft.current;
    caret.current = null;
    if (!pending || !field || pending.text !== text) return;
    field.focus();
    field.setSelectionRange(pending.at, pending.at);
  }, [text]);
  const totals = parsed.beats.map((b) => estimateShot(b.text, b.cues));
  const duration = Math.ceil(totals.reduce((a, b) => a + b, 0));
  const active = Math.min(selected, parsed.beats.length - 1);
  // Mirror the same wrapping and control width so a long line or zoomed text
  // doesn't send the preview to the wrong beat. No manuscript HTML is parsed.
  useLayoutEffect(() => {
    const field = draft.current!,
      rows = mirror.current!;
    const size = () => {
      rows.style.width = field.clientWidth + "px";
    };
    size();
    const observer = new ResizeObserver(size);
    observer.observe(field);
    return () => observer.disconnect();
  }, []);
  function top(list: HTMLElement, index: number) {
    return (list.children[index] as HTMLElement | undefined)?.offsetTop || 0;
  }
  function scroll(el: HTMLElement, y: number) {
    el.scrollTop = y;
    lastScroll.current.set(el, el.scrollTop);
  }
  function reveal(el: HTMLElement, y: number) {
    if (y < el.scrollTop || y + 44 > el.scrollTop + el.clientHeight)
      scroll(el, y - 18);
  }
  function sync(fromDraft: boolean) {
    if (!linked || !parsed.spans.length) return;
    const field = draft.current!,
      list = preview.current!,
      rows = mirror.current!;
    const changed = fromDraft ? field : list;
    if (lastScroll.current.get(changed) === changed.scrollTop) {
      lastScroll.current.delete(changed);
      return;
    }
    const starts = (i: number) =>
      fromDraft ? top(rows, parsed.spans[i].start) : top(list, i);
    let i = parsed.spans.length - 1;
    while (i > 0 && starts(i) > changed.scrollTop + 16) i--;
    const atEnd =
      changed.scrollTop + changed.clientHeight >= changed.scrollHeight - 1;
    if (fromDraft) scroll(list, atEnd ? list.scrollHeight : top(list, i));
    else
      scroll(
        field,
        atEnd ? field.scrollHeight : top(rows, parsed.spans[i].start),
      );
  }
  function locate() {
    const line =
      text.slice(0, draft.current!.selectionStart).split("\n").length - 1;
    const i = parsed.spans.findIndex((span) => span.end >= line);
    const target = i < 0 ? parsed.spans.length - 1 : i;
    if (target < 0) return;
    select(target);
    if (linked) reveal(preview.current!, top(preview.current!, target));
  }
  function go(row: number, end = row) {
    const field = draft.current!;
    const start = sourceRows.slice(0, row).join("\n").length + (row ? 1 : 0);
    field.focus({ preventScroll: true });
    field.setSelectionRange(
      start,
      start + sourceRows.slice(row, end + 1).join("\n").length,
    );
    scroll(field, top(mirror.current!, row) - 12);
    field.scrollIntoView({ block: "nearest" });
  }
  function insert(line: string) {
    const field = draft.current!;
    const offset = field.selectionStart;
    // Keep existing text intact, even when the preview selected a whole beat.
    const pos = text.indexOf("\n", offset);
    const at =
      !text.length ||
      ((offset === 0 || text[offset - 1] === "\n") &&
        (offset === text.length || text[offset] === "\n"))
        ? offset
        : pos < 0
          ? text.length
          : pos;
    const prefix = text.slice(0, at);
    const inserted =
      prefix + (prefix && !prefix.endsWith("\n") ? "\n" : "") + line;
    // Place the caret in the same render as the new text. A later frame
    // would move it after the writer has already started typing.
    const next = inserted + text.slice(at);
    caret.current = { at: inserted.length, text: next };
    change(next);
  }
  const spoken = speakerLine(speaker, emotion);
  return (
    <div className="screenplay-desk">
      <div className="desk-tools">
        <h3>{t("Screenplay draft")}</h3>
        <label className="sync-scroll">
          <input
            type="checkbox"
            checked={linked}
            onChange={(e) => link(e.target.checked)}
          />
          {t("Sync scrolling")}
        </label>
        <small>
          {plural(
            parsed.beats.length,
            {
              one: "{n} beat · about {seconds}s",
              other: "{n} beats · about {seconds}s",
            },
            { seconds: duration },
          )}
        </small>
      </div>
      {!viewer && (
        <div className="insert-tools">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (spoken) insert(spoken);
            }}
          >
            <input
              aria-label={t("Screenplay speaker")}
              placeholder={t("Speaker")}
              list="draft-speakers"
              value={speaker}
              onChange={(e) => setSpeaker(e.target.value)}
            />
            <datalist id="draft-speakers">
              {speakers.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </datalist>
            <input
              aria-label={t("Screenplay emotion")}
              placeholder={t("Emotion")}
              value={emotion}
              onChange={(e) => setEmotion(e.target.value)}
            />
            <button type="submit" className="secondary" disabled={!spoken}>
              <UserRound /> {t("Insert speaker")}
            </button>
          </form>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              insert(cue + ": " + value.trim());
              setValue("");
            }}
          >
            <select
              aria-label={t("Cue type")}
              value={cue}
              onChange={(e) => setCue(e.target.value)}
            >
              {commands.map(({ code, label }) => (
                <option key={code} value={code}>
                  {t(label)}
                </option>
              ))}
            </select>
            <input
              aria-label={t("Cue value")}
              placeholder={cue === "WAIT" ? t("Seconds") : t("Direction")}
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
            <button type="submit" className="secondary">
              <Clapperboard /> {t("Insert cue")}
            </button>
          </form>
        </div>
      )}
      <div className="desk-body">
        <div className="desk-page">
          <div className="desk-paper">
            <textarea
              ref={draft}
              aria-label={t("Screenplay draft")}
              aria-describedby="script-help script-errors"
              aria-invalid={parsed.issues.length > 0}
              readOnly={viewer}
              value={text}
              onChange={(e) => change(e.target.value)}
              onSelect={locate}
              onClick={locate}
              onScroll={() => sync(true)}
            />
            <div className="desk-mirror" ref={mirror} aria-hidden="true">
              {sourceRows.map((row, i) => (
                <div key={i}>{row || "\u00a0"}</div>
              ))}
            </div>
          </div>
          <div id="script-errors" aria-live="polite">
            {parsed.remarks
              .toSorted((a, b) => Number(b.wrong) - Number(a.wrong))
              .map(({ row, about, wrong }) => (
                <button
                  key={row + t(about)}
                  className={wrong ? "script-error" : ""}
                  onClick={() => go(row)}
                >
                  <ArrowDownToLine />
                  {t(about)}
                </button>
              ))}
          </div>
          <small id="script-help">
            {t(
              "Write Speaker [emotion] followed by a colon and the line. Cues apply to the following beat. Creating a conversation leaves the manuscript intact.",
            )}
          </small>
        </div>
        <div className="desk-preview">
          <h3>{t("Screenplay preview")}</h3>
          <ol ref={preview} onScroll={() => sync(false)}>
            {parsed.beats.map((b, i) => (
              <li key={i}>
                <button
                  aria-current={active === i ? "step" : undefined}
                  onClick={() => {
                    select(i);
                    go(parsed.spans[i].start, parsed.spans[i].end);
                  }}
                >
                  <small>
                    {i + 1} · {t("{n}s", { n: Math.ceil(totals[i]) })}
                  </small>
                  {b.cues.map((c, j) => (
                    <small key={j}>
                      {t("{n}s", { n: c.at })} · {t(c.kind)} · {c.value}
                    </small>
                  ))}
                  <strong>
                    {b.speaker || (b.text ? t("Narration") : t("Visual beat"))}
                    {b.emotion && " · " + b.emotion}
                  </strong>
                  {b.text && <span>{b.text}</span>}
                </button>
              </li>
            ))}
          </ol>
          {!parsed.beats.length && (
            <small>{t("Enter a line or direction to preview it here.")}</small>
          )}
        </div>
      </div>
      <div className="flow desk-actions">{children}</div>
    </div>
  );
}
