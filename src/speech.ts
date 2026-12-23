import { pieces } from "./sentences.ts";

// The voice of the browser or the system. There is only one, so starting to
// read in one place stops it in another.

export type Reader = {
  /** The text was read to its end. */
  done: () => void;
  failed: (why: string) => void;
  /** Someone else has the voice now. */
  stopped: () => void;
};
export type Manner = { voice: SpeechSynthesisVoice; speed: number };

export const canSpeak = () =>
  typeof speechSynthesis === "object" &&
  typeof SpeechSynthesisUtterance === "function";

let reading: Reader | undefined,
  turn = 0,
  timer = 0;
// Chrome forgets an utterance that nothing refers to, and its end with it.
let spoken: SpeechSynthesisUtterance | undefined;

export function hush() {
  turn++;
  clearTimeout(timer);
  reading = spoken = undefined;
  if (canSpeak()) speechSynthesis.cancel();
}
/** Stops this reader, and nobody else. */
export function release(reader: Reader) {
  if (reading === reader) hush();
}
export function say(reader: Reader, text: string, { voice, speed }: Manner) {
  const other = reading;
  const busy = speechSynthesis.speaking || speechSynthesis.pending;
  hush();
  if (other && other !== reader) other.stopped();
  reading = reader;
  const mine = turn,
    parts = pieces(text);
  function fail(why: string) {
    if (mine !== turn) return;
    hush();
    reader.failed(why);
  }
  function next() {
    if (mine !== turn) return;
    clearTimeout(timer);
    const part = parts.shift();
    if (part === undefined) return reader.done();
    spoken = new SpeechSynthesisUtterance(part);
    spoken.voice = voice;
    spoken.lang = voice.lang;
    spoken.rate = speed;
    spoken.onstart = () => {
      if (mine === turn) clearTimeout(timer);
    };
    spoken.onend = next;
    spoken.onerror = (e) => fail(e.error);
    // Some browsers say nothing at all when they can't speak.
    // not translated: a code, like those the browser gives
    timer = window.setTimeout(() => fail("silent"), 8000);
    speechSynthesis.speak(spoken);
  }
  // A browser that was just stopped may drop what follows at once. Otherwise
  // it has to start now, while it still belongs to the press of a button.
  if (busy) timer = window.setTimeout(next, 80);
  else next();
}
// A voice goes on after its page is gone.
if (typeof window === "object") window.addEventListener("pagehide", hush);

const primary = (tag: string) => {
  const name = tag.toLowerCase().split(/[-_]/)[0];
  return { iw: "he", nb: "no", nn: "no", in: "id" }[name] ?? name;
};
export const voiceKey = (language: string) =>
  "reading-voice:" + primary(language);
/** The voices for a language, and the one to begin with. */
export function chooseVoice(
  voices: readonly SpeechSynthesisVoice[],
  language: string,
  saved: string | null,
) {
  const fits = (v: SpeechSynthesisVoice) =>
    primary(v.lang) === primary(language);
  const same = voices.filter(fits);
  // An online voice sends the text away, so nobody gets one unasked.
  const local = same.filter((v) => v.localService);
  const exact = local.filter(
    (v) => v.lang.replace("_", "-").toLowerCase() === language.toLowerCase(),
  );
  return {
    same,
    others: voices.filter((v) => !fits(v)),
    voice:
      voices.find((v) => v.voiceURI === saved) ??
      exact.find((v) => v.default) ??
      exact[0] ??
      local.find((v) => v.default) ??
      local[0],
  };
}
