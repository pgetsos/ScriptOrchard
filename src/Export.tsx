import { Download, SlidersHorizontal } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  applies,
  builtIn,
  fileName,
  formats,
  pageSizes,
  papersOf,
  sameOptions,
  savedOptions,
  styles,
  type ExportOptions,
  type Format,
  type PageSize,
  type Style,
} from "../shared/exports";
import { fountain } from "../shared/fountain";
import { may } from "./access";
import {
  rememberedFormat,
  rememberedOptions,
  rememberedParts,
  rememberOptions,
  saveExport,
} from "./exporting";
import { noticeText } from "./fileNotices";
import { saveFile, seal } from "./portable";
import { api, download, today, type Studio } from "./store";
import { useTask } from "./useTask";
import "./transfer.css";
import { t } from "./i18n";

/** The presets of the project, as this version understands them. */
const ownPresets = (s: Studio) =>
  (s.p.publishing?.presets ?? []).map(({ id, name, options }) => ({
    id,
    name,
    options: savedOptions(options),
  }));
/** The choices for a file. The quick export and the page with all options share them. */
export function useChoices(s: Studio) {
  const [{ options, last }, set] = useState(() => ({
    options: rememberedOptions(
      rememberedFormat() ?? (s.preset === "screen" ? "screenplay" : "epub"),
    ),
    last: "",
  }));
  const same = [...ownPresets(s), ...builtIn].filter((preset) =>
    sameOptions(options, preset.options),
  );
  return {
    options,
    /** The preset with exactly these choices. */
    preset: (same.find(({ id }) => id === last) ?? same[0])?.id ?? "",
    /** The preset that was chosen last, even if something changed since. */
    last,
    change: (part: { [name in keyof ExportOptions]?: string | boolean }) =>
      set({ options: { ...options, ...part } as ExportOptions, last }),
    use: (preset: string, options: ExportOptions) =>
      set({ options: { ...options }, last: preset }),
  };
}
export type Choices = ReturnType<typeof useChoices>;

/** Makes files, and says what became of the last one. */
export function useSaving(s: Studio) {
  const [done, tell] = useState<{ name: string; notice: string }>();
  const { busy, error, run } = useTask();
  return {
    busy,
    error,
    done,
    run,
    forget: () => tell(undefined),
    save: (options: ExportOptions, parts?: string[]) =>
      run(async () => {
        tell(undefined);
        await s.save();
        const comments = options.comments && may(s, "comment");
        tell(await saveExport({ ...options, comments }, s.p.title, parts));
      }),
  };
}
export const SaveResult = ({
  busy,
  done,
  error,
}: Pick<ReturnType<typeof useSaving>, "busy" | "done" | "error">) => (
  <>
    <div role="status" className="export-result">
      {busy && <p>{t("Preparing the file…")}</p>}
      {done && <p>{t("Saved {name}", { name: done.name })}</p>}
      {done?.notice && (
        <p className="export-notice">{noticeText(done.notice)}</p>
      )}
    </div>
    {error && <p role="alert">{error}</p>}
  </>
);

export function PresetField({ s, choices }: { s: Studio; choices: Choices }) {
  const own = ownPresets(s),
    { preset, use } = choices;
  const list = (
    presets: readonly { id: string; name: string }[],
    show = (name: string) => name,
  ) =>
    presets.map(({ id, name }) => (
      <option key={id} value={id}>
        {show(name)}
      </option>
    ));
  return (
    <label>
      {t("Preset")}
      <select
        value={preset}
        onChange={(e) => {
          const { value } = e.target;
          const next = [...own, ...builtIn].find(({ id }) => id === value);
          if (next) use(next.id, next.options);
        }}
      >
        {!preset && <option value="">{t("Your own choices")}</option>}
        {own.length > 0 && (
          <optgroup label={t("This project")}>{list(own)}</optgroup>
        )}
        {own.length > 0 ? (
          <optgroup label={t("Built in")}>{list(builtIn, t)}</optgroup>
        ) : (
          list(builtIn, t)
        )}
      </select>
    </label>
  );
}
export function FormatField({ choices }: { choices: Choices }) {
  const { options, last, use } = choices;
  return (
    <label>
      {t("Format", {}, "file")}
      <select
        value={options.format}
        onChange={(e) => use(last, rememberedOptions(e.target.value as Format))}
      >
        {Object.entries(formats).map(([value, { name, extension }]) => (
          <option key={value} value={value}>
            {t(name)} (.{extension})
          </option>
        ))}
      </select>
    </label>
  );
}

/** The manuscript as a file to read, print or send, with few questions. */
export function ExportManuscript({
  s,
  choices,
  more,
  returned,
}: {
  s: Studio;
  choices: Choices;
  /** Opens the page with all options. */
  more: () => void;
  /** Whether that page was just closed. */
  returned: boolean;
}) {
  const { options, change } = choices;
  const saving = useSaving(s);
  const { busy, save, forget } = saving;
  const { format, page, style } = options;
  const [partly] = useState(() => !!rememberedParts());
  const opener = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (returned) opener.current?.focus();
  }, [returned]);
  // What was said about a file doesn't count for the next one.
  const [told, look] = useState(options);
  if (told !== options) {
    look(options);
    forget();
  }
  const discusses = may(s, "comment");
  const check = (
    name: "titles" | "contents" | "numbers" | "comments",
    label: string,
  ) =>
    applies(name, options) && (
      <label className="inline-check">
        <input
          type="checkbox"
          checked={options[name]}
          onChange={(e) => change({ [name]: e.target.checked })}
        />
        {label}
      </label>
    );
  return (
    <section className="stack">
      <h3>{t("Manuscript")}</h3>
      <div className="export-choices">
        <PresetField s={s} choices={choices} />
        <FormatField choices={choices} />
        {applies("page", options) && (
          <label>
            {t("Page size")}
            <select
              value={page}
              onChange={(e) => change({ page: e.target.value as PageSize })}
            >
              {papersOf(format).map((p) => (
                <option key={p} value={p}>
                  {t(pageSizes[p].name)}
                </option>
              ))}
            </select>
          </label>
        )}
        {applies("style", options) && (
          <label>
            {t("Style")}
            <select
              value={style}
              onChange={(e) => change({ style: e.target.value as Style })}
            >
              {Object.entries(styles).map(([value, name]) => (
                <option key={value} value={value}>
                  {t(name)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div className="export-checks">
        {check("titles", t("Scene titles"))}
        {check("contents", t("Contents page"))}
        {check("numbers", t("Scene numbers"))}
        {discusses && check("comments", t("Comments"))}
      </div>
      <div className="export-others">
        <button
          className="primary"
          disabled={busy}
          onClick={() => {
            rememberOptions(options);
            void save(discusses ? options : { ...options, comments: false });
          }}
        >
          <Download />
          {t("Download {name}", { name: t(formats[format].name) })}
        </button>
        <button ref={opener} className="secondary" onClick={more}>
          <SlidersHorizontal />
          {t("More options and preview")}
        </button>
      </div>
      {partly && (
        <small>
          {t(
            "This saves the whole book. The chapters you chose are under “More options and preview”.",
          )}
        </small>
      )}
      <SaveResult {...saving} />
      <div className="export-others">
        <small>{t("Plain text")}</small>
        <button
          disabled={busy}
          onClick={() => save({ ...options, format: "markdown" })}
        >
          <Download />
          {t("Manuscript (.md)")}
        </button>
        <button
          disabled={busy}
          onClick={() => save({ ...options, format: "chapters" })}
        >
          <Download />
          {t("One file for each chapter (.zip)")}
        </button>
        <button
          disabled={busy}
          onClick={() => save({ ...options, format: "text" })}
        >
          <Download />
          {t("Without formatting (.txt)")}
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
          {t("Screenplay (.fountain)")}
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
        today() +
        (encrypted ? "-locked" : "") +
        ".scriptorchard",
    );
    secret("");
    repeat("");
  }
  return (
    <section className="stack">
      <h3>{t("Portable project")}</h3>
      <small>
        {t(
          "Current project with linked media, up to 128 MiB. Keep a workspace backup for earlier revisions and accounts.",
        )}
      </small>
      <label className="inline-check">
        <input
          type="checkbox"
          checked={encrypted}
          onChange={(e) => protect(e.target.checked)}
        />
        {t("Encrypt portable backup")}
      </label>
      {encrypted && (
        <>
          <label>
            {t("Backup passphrase")}
            <input
              type="password"
              autoComplete="new-password"
              value={phrase}
              onChange={(e) => secret(e.target.value)}
            />
          </label>
          <label>
            {t("Repeat passphrase")}
            <input
              type="password"
              autoComplete="new-password"
              value={again}
              onChange={(e) => repeat(e.target.value)}
            />
          </label>
          <small>
            {t(
              "Use 12 or more characters. A lost passphrase cannot be recovered.",
            )}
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
        {t("Save portable project (.scriptorchard)")}
      </button>
      <div className="export-others">
        <button disabled={busy} onClick={() => run(() => download(s.p))}>
          <Download />
          {t("Project data (.json)")}
        </button>
      </div>
      <small>
        {window.orchard
          ? t(
              "Project JSON includes the current text and image references. For revision history and original images, use Settings → Workspace → Back up and restore.",
            )
          : t(
              "Project JSON includes the current text and image references. For revision history and original images, use Settings → Workspace → Server backups.",
            )}
      </small>
    </section>
  );
}
