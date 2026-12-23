import { languageDirection } from "./direction";
import { languageName } from "./dates";
import { speak } from "./i18n";
import { keep, recallText } from "./local";

// Which language the interface has. Each file in src/locales is a language,
// named by its code. The choice belongs to the account. The browser remembers
// it as well, for the sign-in page and the pages for people with a link.

const files = import.meta.glob<Record<string, string>>("./locales/*.json", {
  import: "default",
});
const codeOf = (file: string) =>
  file.slice("./locales/".length, -".json".length);
export const languages = ["en", ...Object.keys(files).map(codeOf)];
/** "Ελληνικά" for "el": people look for their own language by its own name. */
export function ownName(code: string) {
  const name = languageName(code, code);
  return name.charAt(0).toLocaleUpperCase(code) + name.slice(1);
}
const key = "interface-language";

/** The language for a choice. "" follows the browser. */
export function languageFor(choice: string, wanted = navigator.languages) {
  for (const code of choice ? [choice] : wanted) {
    const base = code.split("-")[0];
    const found = [code, base].find((x) => languages.includes(x));
    if (found) return found;
  }
  return "en";
}

/**
 * Development only: ?lang=en-XA shows every translated text longer and in
 * brackets, ar-XB also from right to left, and ?lang= ends it. src/pseudo.ts
 */
async function invented() {
  const asked =
    new URLSearchParams(location.search).get("lang") ??
    sessionStorage.getItem("lang") ??
    "";
  sessionStorage.setItem("lang", asked);
  if (asked !== "en-XA" && asked !== "ar-XB") return false;
  const { pseudo } = await import("./pseudo");
  speak("en-XA", pseudo(await files["./locales/el.json"]()));
  document.documentElement.dir = asked === "ar-XB" ? "rtl" : "ltr";
  return true;
}

// Nothing yet: English needs the country of the browser for its dates as well.
let shown = "";
async function turnTo(choice: string) {
  if (import.meta.env.DEV && (await invented())) return;
  let code = languageFor(choice);
  if (code !== shown) {
    let texts = {};
    try {
      if (code !== "en") texts = await files[`./locales/${code}.json`]();
    } catch {
      // Without a connection English is better than an empty page.
      code = "en";
    }
    shown = code;
    speak(code, texts, navigator.languages);
  }
  document.documentElement.lang = code;
  document.documentElement.dir = languageDirection(code);
}
/** What this browser remembers. "" follows the browser. */
export const chosenLanguage = () => recallText(key);
export const rememberLanguage = (choice: string) => keep(key, choice);
/** Takes over the choice of the account, before the workspace is drawn. */
export async function followLanguage(choice: string | null | undefined) {
  // Servers before 0.13 and copies on the device don't know it.
  if (choice === undefined) return;
  keep(key, choice ?? "");
  await turnTo(choice ?? "");
}
/** Wait for this before drawing anything. */
export const languageReady = turnTo(chosenLanguage());
