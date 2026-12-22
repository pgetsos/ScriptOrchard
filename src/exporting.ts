import { cleanText } from "../shared/doc";
import {
  defaultOptions,
  exportUrl,
  fileName,
  formats,
  noticeHeader,
  readOptions,
  type ExportOptions,
  type Format,
} from "../shared/exports";
import { saveFile } from "./portable";
import { book } from "./store";

/** What the server wants the writer to know about a file, as plain text. */
export function readNotice(value: string | null) {
  try {
    return cleanText(decodeURIComponent(value ?? ""))
      .trim()
      .slice(0, 500);
  } catch {
    // A damaged note is no reason to refuse the file.
    return "";
  }
}

/** Saves a file that the server makes, and returns its name and any notice. */
export async function saveExport(options: ExportOptions, title: string) {
  const lostContact =
    "Could not reach the server. Check your connection and try again.";
  const response = await fetch(exportUrl(book, options), {
    headers: { "X-Writer": "1" },
  }).catch(() => {
    throw Error(lostContact);
  });
  if (response.status === 401) throw Error("Sign in to continue");
  if (!response.ok) {
    const reason = await response.json().catch(() => null);
    throw Error(
      (typeof reason?.error === "string" && reason.error) ||
        "Could not make this file. Try again.",
    );
  }
  // A proxy can answer with its own sign-in page.
  if (/^text\/html/i.test(response.headers.get("Content-Type") ?? ""))
    throw Error("The server sent a web page instead of the file. Sign in.");
  const file = await response.blob().catch(() => {
    throw Error(lostContact);
  });
  const name = fileName(title, formats[options.format].extension);
  saveFile(file, name);
  return { name, notice: readNotice(response.headers.get(noticeHeader)) };
}

// The choices of the last export, on this device.
const key = "export-options";
export function rememberedFormat(): Format | undefined {
  const format = localStorage.getItem(key) ?? "";
  return Object.hasOwn(formats, format) ? (format as Format) : undefined;
}
export function rememberedOptions(format: Format) {
  const query = localStorage.getItem(key + ":" + format) ?? "";
  const options = readOptions(
    format,
    Object.fromEntries(new URLSearchParams(query)),
  );
  return typeof options === "string" ? defaultOptions(format) : options;
}
export function rememberOptions(options: ExportOptions) {
  localStorage.setItem(key, options.format);
  localStorage.setItem(
    key + ":" + options.format,
    exportUrl("", options).split("?")[1],
  );
}
