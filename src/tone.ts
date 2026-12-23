// Colours and text size of the pages for readers. They are kept in the
// browser, next to what somebody chose in the workspace.
import { channel } from "./ui";

export const tones = ["Device", "Paper", "Midnight", "Forest"] as const;
export type Tone = (typeof tones)[number];
export const sizes = { least: 15, usual: 19, most: 34 };

function recall(name: string) {
  try {
    return localStorage.getItem(name);
  } catch {
    return null;
  }
}
function keep(name: string, value: string) {
  try {
    localStorage.setItem(name, value);
  } catch {
    // It still holds until the page is closed.
  }
}
/** The theme of the workspace, for people who have an account too. */
function workspace() {
  try {
    return JSON.parse(recall("desk-v1") ?? "{}")?.theme;
  } catch {
    return undefined;
  }
}
const known = (value: unknown) => tones.find((tone) => tone === value);
const size = Number(recall("reading-size"));
export const look = channel({
  tone: known(recall("reading-theme")) ?? known(workspace()) ?? "Device",
  size:
    size >= sizes.least && size <= sizes.most ? Math.round(size) : sizes.usual,
});
const dark = matchMedia("(prefers-color-scheme: dark)");
export function applyTone() {
  const { tone } = look.get();
  const shown =
    tone === "Device" ? (dark.matches ? "Midnight" : "Paper") : tone;
  document.documentElement.dataset.theme = shown;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute(
      "content",
      getComputedStyle(document.documentElement)
        .getPropertyValue("--base")
        .trim(),
    );
}
dark.addEventListener("change", applyTone);
export function chooseTone(tone: Tone) {
  keep("reading-theme", tone);
  look.set({ ...look.get(), tone });
  applyTone();
}
export function chooseSize(size: number) {
  keep("reading-size", String(size));
  look.set({ ...look.get(), size });
}
