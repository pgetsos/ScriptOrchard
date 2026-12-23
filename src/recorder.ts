import { channel } from "./ui";
import { storeAudio } from "./media";

/**
 * One microphone take. It lives outside the components, so leaving a line
 * never drops what was said: the take is finished and stored on the line
 * where it began.
 */
export type Take = {
  line: string;
  /** Speaker and wording, for messages shown beside another line. */
  label: string;
  phase: "recording" | "storing" | "failed";
  error?: string;
};
export const taking = channel<Take | undefined>(undefined);
let recorder: MediaRecorder | undefined;
let retry: (() => void) | undefined;

const limit = 90000;
const guard = (e: BeforeUnloadEvent) => {
  e.preventDefault();
  e.returnValue = true;
};
function show(take?: Take) {
  taking.set(take);
  if (take) window.addEventListener("beforeunload", guard);
  else window.removeEventListener("beforeunload", guard);
}

/**
 * Starts recording and answers false when `wanted` says the line was left
 * before the microphone was ready. `keep` receives the stored recording.
 */
export async function startTake(
  line: string,
  label: string,
  keep: (audio: string) => void,
  wanted: () => boolean,
) {
  const mime = ["audio/webm", "audio/mp4", "audio/ogg"].find((x) =>
    MediaRecorder.isTypeSupported(x),
  );
  if (!mime || !navigator.mediaDevices) throw Error();
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const release = () => stream.getTracks().forEach((t) => t.stop());
  if (!wanted() || taking.get()) {
    release();
    return false;
  }
  try {
    const r = (recorder = new MediaRecorder(stream, {
      mimeType: mime,
      audioBitsPerSecond: 64000,
    }));
    const chunks: Blob[] = [];
    r.ondataavailable = (e) => chunks.push(e.data);
    const timer = setTimeout(stopTake, limit);
    r.onstop = () => {
      clearTimeout(timer);
      release();
      recorder = undefined;
      const sound = new Blob(chunks, { type: mime });
      if (!sound.size)
        return show({
          line,
          label,
          phase: "failed",
          error: "The take is silent. Record again.",
        });
      retry = () => {
        show({ line, label, phase: "storing" });
        // Browsers record WebM or MP4; store WAV so Godot can play it.
        // not translated: the name of a file in the project
        storeAudio(sound, "Take " + line).then(
          (audio) => {
            retry = undefined;
            show();
            keep(audio);
          },
          (e) =>
            show({
              line,
              label,
              phase: "failed",
              error: e.message || "Could not store the take.",
            }),
        );
      };
      retry();
    };
    r.start();
    show({ line, label, phase: "recording" });
    return true;
  } catch (e) {
    release();
    throw e;
  }
}
/** Ends the recording and keeps it. */
export function stopTake() {
  if (recorder?.state === "recording") recorder.stop();
}
export const canRetry = () => !!retry;
export const retryTake = () => retry?.();
export function discardTake() {
  retry = undefined;
  show();
}
