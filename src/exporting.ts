import { cleanText } from "../shared/doc";
import {
  defaultOptions,
  exportUrl,
  fileName,
  formats,
  noticeHeader,
  readOptions,
  readParts,
  type BookPreview,
  type ExportOptions,
  type Format,
  type PagePreview,
} from "../shared/exports";
import { remember } from "./i18n";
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

const lostContact =
  "Could not reach the server. Check your connection and try again.";
async function ask(address: string, body?: object, signal?: AbortSignal) {
  const response = await fetch(address, {
    signal,
    headers: {
      "X-Writer": "1",
      ...(body
        ? { "Content-Type": "application/json", "X-Project": book }
        : {}),
    },
    ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
  }).catch(() => {
    throw Error(lostContact);
  });
  if (response.status === 401) throw Error("Sign in to continue");
  if (!response.ok) {
    const reason = await response.json().catch(() => null);
    // A sentence with values in it comes with its pattern.
    if (reason?.text && reason.values) remember(reason, reason.error);
    throw Error(
      (typeof reason?.error === "string" && reason.error) ||
        "Could not make this file. Try again.",
    );
  }
  // A proxy can answer with its own sign-in page.
  if (/^text\/html/i.test(response.headers.get("Content-Type") ?? ""))
    throw Error("The server sent a web page instead of the file. Sign in.");
  return response;
}

/**
 * Saves a file that the server makes, and returns its name and any notice.
 * `parts` names the chapters and scenes of a file that has not all of them.
 */
export async function saveExport(
  options: ExportOptions,
  title: string,
  parts?: string[],
) {
  const response = parts
    ? await ask("/api/export", { ...options, parts })
    : await ask(exportUrl(book, options));
  const file = await response.blob().catch(() => {
    throw Error(lostContact);
  });
  const name = fileName(title, formats[options.format].extension);
  saveFile(file, name);
  return { name, notice: readNotice(response.headers.get(noticeHeader)) };
}

export type Preview = { notice: string } & (
  { book: BookPreview } | { print: PagePreview }
);
/** The first pages of the file that these choices make. */
export async function loadPreview(
  options: ExportOptions,
  parts: string[] | undefined,
  signal: AbortSignal,
): Promise<Preview> {
  const response = await ask(
    "/api/export/preview",
    { ...options, parts },
    signal,
  );
  const pages = await response.json().catch(() => {
    throw Error(lostContact);
  });
  const notice = readNotice(response.headers.get(noticeHeader));
  return options.format === "epub"
    ? { book: pages, notice }
    : { print: pages, notice };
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

// Only the page that shows them uses the chapters of the last time. A quick
// export has the whole book.
const partsKey = "export-parts:" + book;
export function rememberedParts() {
  try {
    return readParts(JSON.parse(localStorage.getItem(partsKey) ?? ""));
  } catch {
    return undefined;
  }
}
export function rememberParts(parts?: string[]) {
  try {
    if (parts?.length) localStorage.setItem(partsKey, JSON.stringify(parts));
    else localStorage.removeItem(partsKey);
  } catch {
    // A full storage only means choosing them again.
  }
}
