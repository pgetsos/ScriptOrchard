import { Download } from "lucide-react";
import { useState } from "react";
import {
  fileName,
  formats,
  pageSizes,
  wordStyles,
  type ExportOptions,
  type Format,
  type PageSize,
  type WordStyle,
} from "../shared/exports";
import { fountain } from "../shared/fountain";
import {
  rememberedFormat,
  rememberedOptions,
  rememberOptions,
  saveExport,
} from "./exporting";
import { saveFile, seal } from "./portable";
import { api, download, type Studio } from "./store";
import { useTask } from "./useTask";
import "./transfer.css";

const choices: Format[] = ["epub", "pdf", "word", "screenplay"];
const papers = Object.keys(pageSizes) as PageSize[];
/** The page sizes of a format. An EPUB fits the screen it is read on. */
const papersOf: Partial<Record<Format, PageSize[]>> = {
  pdf: papers,
  word: papers,
  screenplay: ["letter", "a4"],
};

/** The manuscript as a file to read, print or send. */
export function ExportManuscript({ s }: { s: Studio }) {
  const [options, set] = useState(() =>
    rememberedOptions(
      rememberedFormat() ?? (s.preset === "screen" ? "screenplay" : "epub"),
    ),
  );
  const [done, tell] = useState<{ name: string; notice: string }>();
  const { busy, error, run } = useTask();
  const { format, page, style } = options;
  const change = (part: Partial<ExportOptions>) => {
    set({ ...options, ...part });
    tell(undefined);
  };
  const save = (options: ExportOptions) =>
    run(async () => {
      tell(undefined);
      await s.save();
      tell(await saveExport(options, s.p.title));
    });
  const check = (
    name: "titles" | "contents" | "numbers" | "comments",
    label: string,
  ) => (
    <label className="inline-check">
      <input
        type="checkbox"
        checked={options[name]}
        onChange={(e) => change({ [name]: e.target.checked })}
      />
      {label}
    </label>
  );
  const prose = format !== "screenplay";
  const viewer = s.user.role === "viewer";
  return (
    <section className="stack">
      <h3>Manuscript</h3>
      <div className="export-choices">
        <label>
          Format
          <select
            value={format}
            onChange={(e) => {
              set(rememberedOptions(e.target.value as Format));
              tell(undefined);
            }}
          >
            {choices.map((f) => (
              <option key={f} value={f}>
                {formats[f].name} (.{formats[f].extension})
              </option>
            ))}
          </select>
        </label>
        {papersOf[format] && (
          <label>
            Page size
            <select
              value={page}
              onChange={(e) => change({ page: e.target.value as PageSize })}
            >
              {papersOf[format].map((p) => (
                <option key={p} value={p}>
                  {pageSizes[p].name}
                </option>
              ))}
            </select>
          </label>
        )}
        {format === "word" && (
          <label>
            Style
            <select
              value={style}
              onChange={(e) => change({ style: e.target.value as WordStyle })}
            >
              {Object.entries(wordStyles).map(([value, name]) => (
                <option key={value} value={value}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div className="export-checks">
        {prose && check("titles", "Scene titles")}
        {prose &&
          !(format === "word" && style === "manuscript") &&
          check("contents", "Contents page")}
        {!prose && check("numbers", "Scene numbers")}
        {format === "word" && !viewer && check("comments", "Comments")}
      </div>
      <button
        className="primary self-start"
        disabled={busy}
        onClick={() => {
          rememberOptions(options);
          void save(viewer ? { ...options, comments: false } : options);
        }}
      >
        <Download />
        Download {formats[format].name}
      </button>
      <div role="status" className="export-result">
        {busy && <p>Preparing the file…</p>}
        {done && <p>Saved {done.name}</p>}
        {done?.notice && <p className="export-notice">{done.notice}</p>}
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="export-others">
        <small>Plain text</small>
        <button
          disabled={busy}
          onClick={() => save({ ...options, format: "markdown" })}
        >
          <Download />
          Manuscript (.md)
        </button>
        <button
          disabled={busy}
          onClick={() =>
            saveFile(
              new Blob([fountain(s.p)], { type: "text/plain" }),
              fileName(s.p.title, "fountain"),
            )
          }
        >
          <Download />
          Screenplay (.fountain)
        </button>
      </div>
    </section>
  );
}

/** The whole project, to keep or to open somewhere else. */
export function SaveProject({ s }: { s: Studio }) {
  const [phrase, secret] = useState(""),
    [again, repeat] = useState(""),
    [encrypted, protect] = useState(false);
  const { busy, error, run } = useTask();
  async function portable() {
    if (encrypted && (!phrase || phrase !== again))
      throw Error("Enter a matching passphrase twice.");
    await s.save();
    const data = await api("portable");
    const raw = new TextEncoder().encode(JSON.stringify(data)).buffer;
    saveFile(
      encrypted
        ? await seal(raw, phrase)
        : new Blob([raw], { type: "application/octet-stream" }),
      "ScriptOrchard-" +
        new Date().toISOString().slice(0, 10) +
        (encrypted ? "-locked" : "") +
        ".scriptorchard",
    );
    secret("");
    repeat("");
  }
  return (
    <section className="stack">
      <h3>Portable project</h3>
      <small>
        Current project with linked media, up to 128 MiB. Keep a workspace
        backup for earlier revisions and accounts.
      </small>
      <label className="inline-check">
        <input
          type="checkbox"
          checked={encrypted}
          onChange={(e) => protect(e.target.checked)}
        />
        Encrypt portable backup
      </label>
      {encrypted && (
        <>
          <label>
            Backup passphrase
            <input
              type="password"
              autoComplete="new-password"
              value={phrase}
              onChange={(e) => secret(e.target.value)}
            />
          </label>
          <label>
            Repeat passphrase
            <input
              type="password"
              autoComplete="new-password"
              value={again}
              onChange={(e) => repeat(e.target.value)}
            />
          </label>
          <small>
            Use 12 or more characters. A lost passphrase cannot be recovered.
          </small>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <button
        className="secondary self-start"
        disabled={busy}
        onClick={() => run(portable)}
      >
        <Download />
        Save portable project (.scriptorchard)
      </button>
      <div className="export-others">
        <button disabled={busy} onClick={() => run(() => download(s.p))}>
          <Download />
          Project data (.json)
        </button>
      </div>
      <small>
        Project JSON includes the current text and image references. For
        revision history and original images, use Settings →{" "}
        {window.orchard ? "Workspace → Back up and restore" : "Server backups"}.
      </small>
    </section>
  );
}
