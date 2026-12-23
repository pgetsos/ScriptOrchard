import "./readAloud.css";
import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { NodeSelection, Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import {
  ChevronsLeft,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  X,
} from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { languageName } from "./dates";
import { textLanguage } from "./direction";
import { keep, recallText } from "./local";
import { movesOf } from "./changedText";
import { sentences, type Part } from "./sentences";
import {
  canSpeak,
  chooseVoice,
  release,
  say,
  voiceKey,
  type Reader,
} from "./speech";
import type { Studio } from "./store";
import { spotOf, textPlaces } from "./textPlaces";
import { goesOn, readNext } from "./useReadAloud";
import { locale, number, t } from "./i18n";

/** The sentence being read, and the selection to stay in. */
type Place = Part & { within?: Part };
const key = new PluginKey<Place | null>("readAloud");
// The place moves along when the text around it changes.
const place = () =>
  new Plugin<Place | null>({
    key,
    state: {
      init: () => null,
      apply(tr, old) {
        const meta = tr.getMeta(key) as Place | null | undefined;
        if (meta !== undefined) return meta;
        if (!old || !tr.docChanged) return old;
        const moves = movesOf(tr);
        const move = ({ from, to }: Part) => ({
          from: moves.map(from, 1),
          to: Math.max(moves.map(from, 1), moves.map(to, -1)),
        });
        return { ...move(old), within: old.within && move(old.within) };
      },
    },
    props: {
      decorations(state) {
        const at = key.getState(state);
        return at && at.to > at.from
          ? DecorationSet.create(state.doc, [
              Decoration.inline(at.from, at.to, { class: "read-now" }),
            ])
          : null;
      },
    },
  });

/** Every sentence of a scene. Footnotes and descriptions are left out. */
const allSentences = (doc: PMNode, language: string): Part[] =>
  textPlaces(doc)
    .filter((x) => !x.inside)
    .flatMap((x) =>
      sentences(x.text, language).map(({ from, to }) =>
        spotOf(x, from, to - from),
      ),
    );
/** What to say for a part of the text. */
const wordsOf = (doc: PMNode, { from, to }: Part) =>
  doc
    .textBetween(from, to, " ", (node) =>
      node.type.name === "footnote" ? "" : " ",
    )
    .replaceAll("\u00ad", "");

const speeds = [0.75, 1, 1.25, 1.5, 2];

type Now = {
  voice?: SpeechSynthesisVoice;
  speed: number;
  language: string;
  s: Studio;
};
/** The voices of this browser, or undefined while it may still find some. */
function useVoices() {
  const [voices, set] = useState<SpeechSynthesisVoice[]>();
  useEffect(() => {
    if (!canSpeak()) return set([]);
    const read = () => {
      const found = speechSynthesis.getVoices();
      if (found.length) set(found);
    };
    read();
    const late = setTimeout(() => set((v) => v ?? []), 2000);
    speechSynthesis.addEventListener?.("voiceschanged", read);
    return () => {
      clearTimeout(late);
      speechSynthesis.removeEventListener?.("voiceschanged", read);
    };
  }, []);
  return voices;
}

export function ReadAloud({
  s,
  editor,
  scene,
  second,
  asked,
  close,
}: {
  s: Studio;
  editor: Editor;
  scene: string;
  second?: boolean;
  /** Counts the times someone asked for it, also while it is open. */
  asked: number;
  close: () => void;
}) {
  const language = textLanguage(s.p).lang ?? navigator.language;
  // Reading came here from the scene before.
  const [follows] = useState(() => goesOn(scene));
  const [playing, play] = useState(false),
    [note, tell] = useState(""),
    // Reading starts as soon as there is a voice.
    [waiting, wait] = useState(true),
    [saved, save] = useState(() => recallText(voiceKey(language))),
    [speed, setSpeed] = useState(
      () => Number(recallText("reading-speed")) || 1,
    );
  const voices = useVoices();
  const { same, others, voice } = chooseVoice(voices ?? [], language, saved);
  const box = useRef<HTMLDivElement>(null);
  // Where the selection was when reading began, to notice a new one.
  const began = useRef("");
  const now = useRef<Now>({ voice, speed, language, s });
  now.current = { voice, speed, language, s };

  const [reader] = useState(() => {
    const at = () => key.getState(editor.state) ?? null;
    function mark(to: Place | null) {
      if (editor.isDestroyed) return;
      if (!key.get(editor.state)) editor.registerPlugin(place());
      editor.view.dispatch(
        editor.state.tr.setMeta(key, to).setMeta("addToHistory", false),
      );
    }
    /** The sentences to read, cut to the selection if there is one. */
    function parts(within?: Part) {
      const all = allSentences(editor.state.doc, now.current.language);
      if (!within) return all;
      return all
        .filter((x) => x.to > within.from && x.from < within.to)
        .map((x) => ({
          from: Math.max(x.from, within.from),
          to: Math.min(x.to, within.to),
        }));
    }
    function read(part: Part | undefined, within?: Part) {
      const { voice, speed } = now.current;
      if (!voice) return;
      if (!part) return finish(within);
      mark({ ...part, within });
      // Someone who writes meanwhile stays where they are.
      if (!editor.isFocused)
        editor.view.dom
          .querySelector(".read-now")
          ?.scrollIntoView({ block: "nearest" });
      tell("");
      play(true);
      say(self, wordsOf(editor.state.doc, part), { voice, speed });
    }
    function finish(within?: Part) {
      release(self);
      mark(null);
      play(false);
      if (within) return tell(t("That was the selection."));
      const { rows, go } = now.current.s,
        i = rows.findIndex((r) => r.scene.id === scene),
        after = rows[i + 1];
      if (second) return tell(t("That was the end of the scene."));
      if (!after || after.chapter.id !== rows[i].chapter.id)
        return tell(t("That was the end of the chapter."));
      readNext(after.scene.id, !!box.current?.contains(document.activeElement));
      go(after.scene.id);
    }
    /** Reads the selection, or on from the sentence with the cursor. */
    function begin() {
      const { selection } = editor.state,
        { from, to, empty } = selection;
      began.current = from + "-" + to;
      if (!empty && !(selection instanceof NodeSelection)) {
        const within = { from, to };
        return read(parts(within)[0], within);
      }
      const all = parts();
      // At the end of a scene there is nothing left, so it starts over.
      read(all.find((x) => x.to > from) ?? all[0]);
    }
    const self = {
      done() {
        const was = at();
        if (was)
          read(
            parts(was.within).find((x) => x.from >= was.to),
            was.within,
          );
      },
      failed(why: string) {
        play(false);
        tell(
          why === "not-allowed"
            ? t("The browser waits for you. Press Read to start.")
            : why === "network"
              ? t("This voice is online and can’t be reached. Choose another.")
              : t("The voice didn’t speak. Try again, or choose another."),
        );
      },
      stopped: () => play(false),
      pause() {
        release(self);
        play(false);
      },
      /** Reads the sentence again, as browsers lose their place in it. */
      resume() {
        const was = at(),
          { from, to } = editor.state.selection;
        if (!was || began.current !== from + "-" + to) return begin();
        const same = parts(was.within).find((x) => x.to > was.from);
        read(same, was.within);
      },
      again() {
        const was = at();
        if (was) read(was, was.within);
      },
      skip(by: 1 | -1) {
        const was = at();
        if (!was) return begin();
        const all = parts(was.within);
        read(
          by > 0
            ? all.find((x) => x.from >= was.to)
            : (all.findLast((x) => x.from < was.from) ?? all[0]),
          was.within,
        );
      },
      fromStart() {
        const { rows, go } = now.current.s,
          chapter = rows.find((r) => r.scene.id === scene)?.chapter.id,
          first = rows.find((r) => r.chapter.id === chapter);
        if (second || !first || first.scene.id === scene) return self.top();
        readNext(first.scene.id, true);
        go(first.scene.id);
      },
      top() {
        const { from, to } = editor.state.selection;
        began.current = from + "-" + to;
        read(parts()[0]);
      },
      begin,
      clear: () => mark(null),
    } satisfies Reader & Record<string, unknown>;
    return self;
  });

  const start = useEffectEvent(() => {
    if (!waiting || !voice) return;
    wait(false);
    if (follows) reader.top();
    else reader.begin();
  });
  useEffect(() => start(), [voice]);
  const toggle = useEffectEvent(() => {
    if (playing) reader.pause();
    else if (!waiting) reader.resume();
  });
  const seen = useRef(asked);
  useEffect(() => {
    if (seen.current !== asked) toggle();
    seen.current = asked;
  }, [asked]);
  useEffect(() => {
    if (!follows || follows.focus) box.current?.focus();
    return () => {
      release(reader);
      reader.clear();
    };
  }, [follows, reader]);

  const press = useEffectEvent((e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    close();
  });
  useEffect(() => {
    const el = box.current!,
      key = (e: KeyboardEvent) => press(e);
    el.addEventListener("keydown", key);
    return () => el.removeEventListener("keydown", key);
  }, []);

  const online = voice && !voice.localService;
  const named = { language: languageName(language, locale, "dialect") };
  const problem = !voices
    ? t("Looking for a voice…")
    : !voices.length
      ? t(
          "This browser has no voice. Add one in the speech settings of your system, or use another browser.",
        )
      : voice
        ? ""
        : same.length
          ? t(
              "The voices for {language} are online and get the text that they read. Choose one to start.",
              named,
            )
          : t(
              "There is no voice for {language} here. Add one in the speech settings of your system, or choose another.",
              named,
            );
  const options = (list: SpeechSynthesisVoice[]) =>
    list.map((v) => (
      <option key={v.voiceURI} value={v.voiceURI}>
        {v.localService ? v.name : t("{name} (online)", { name: v.name })}
      </option>
    ));
  return (
    <div
      role="group"
      ref={box}
      className="read-aloud"
      aria-label={t("Read aloud")}
      tabIndex={-1}
    >
      <div>
        <button
          title={
            second
              ? t("From the start of the scene")
              : t("From the start of the chapter")
          }
          disabled={!voice}
          onClick={reader.fromStart}
        >
          <ChevronsLeft />
        </button>
        <button
          title={t("Previous sentence")}
          disabled={!voice}
          onClick={() => reader.skip(-1)}
        >
          <SkipBack />
        </button>
        <button
          className="accent"
          title={playing ? t("Pause") : t("Read")}
          disabled={!voice}
          onClick={playing ? reader.pause : reader.resume}
        >
          {playing ? <Pause /> : <Play />}
        </button>
        <button
          title={t("Next sentence")}
          disabled={!voice}
          onClick={() => reader.skip(1)}
        >
          <SkipForward />
        </button>
      </div>
      {!!voices?.length && (
        <>
          <select
            aria-label={t("Voice")}
            value={voice?.voiceURI ?? ""}
            onChange={(e) => {
              const uri = e.target.value;
              const chosen = voices.find((v) => v.voiceURI === uri);
              keep(voiceKey(language), uri);
              save(uri);
              wait(false);
              now.current = { ...now.current, voice: chosen };
              reader.resume();
            }}
          >
            {!voice && (
              <option value="" disabled>
                {t("Choose a voice")}
              </option>
            )}
            {same.length > 0 && (
              <optgroup label={named.language}>{options(same)}</optgroup>
            )}
            {others.length > 0 && (
              <optgroup label={t("Other languages")}>
                {options(others)}
              </optgroup>
            )}
          </select>
          <select
            aria-label={t("Speed")}
            value={speed}
            onChange={(e) => {
              const chosen = Number(e.target.value);
              keep("reading-speed", String(chosen));
              setSpeed(chosen);
              now.current = { ...now.current, speed: chosen };
              if (playing) reader.again();
            }}
          >
            {speeds.map((x) => (
              <option key={x} value={x}>
                {number(x)}×
              </option>
            ))}
          </select>
        </>
      )}
      <button title={t("Stop reading aloud")} onClick={close}>
        <X />
      </button>
      <small role="status">
        {problem ||
          note ||
          (online
            ? t("This voice is online and gets the text that it reads.")
            : "")}
      </small>
    </div>
  );
}
