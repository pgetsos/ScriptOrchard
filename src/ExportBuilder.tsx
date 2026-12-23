import { ArrowLeft, Download, Save, Trash2 } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  applies,
  chosenIn,
  fonts,
  formats,
  headings,
  marks,
  pageSizes,
  papersOf,
  partsOf,
  spacings,
  styles,
  type Choice,
  type ExportOptions,
  type Flag,
} from "../shared/exports";
import type { ExportPreset, Publishing } from "../shared/schema";
import { may } from "./access";
import { ExportPreview } from "./ExportPreview";
import { ExportScenes } from "./ExportScenes";
import { CoverField, TextField, textOf, type TextName } from "./ExportTexts";
import { rememberedParts, rememberOptions, rememberParts } from "./exporting";
import {
  FormatField,
  PresetField,
  SaveResult,
  useSaving,
  type Choices,
} from "./Export";
import type { Studio } from "./store";
import "./export.css";
import { t } from "./i18n";

const mostPresets = 50;

/** Keeps the choices under a name, for everybody who writes in the project. */
function Presets({ s, choices }: { s: Studio; choices: Choices }) {
  const { options, preset, last } = choices;
  const own = s.p.publishing?.presets ?? [],
    chosen = own.find(({ id }) => id === preset);
  const [name, rename] = useState<string>(),
    opener = useRef<HTMLButtonElement>(null);
  const title = name?.trim() ?? "",
    same = own.find((x) => x.name.toLowerCase() === title.toLowerCase());
  const full = !same && own.length >= mostPresets;
  const close = () => {
    rename(undefined);
    requestAnimationFrame(() => opener.current?.focus());
  };
  function save() {
    if (!title || full) return;
    const saved: ExportPreset = {
      id: same?.id ?? crypto.randomUUID(),
      name: title,
      options: { ...options },
    };
    s.update((p) => {
      const publishing: Publishing = (p.publishing ??= {}),
        list = publishing.presets ?? [];
      publishing.presets = same
        ? list.map((x) => (x.id === saved.id ? saved : x))
        : [...list, saved];
    });
    choices.use(saved.id, options);
    close();
  }
  if (name === undefined)
    return (
      <div className="export-others">
        <button
          type="button"
          ref={opener}
          // A preset that was changed is likely to be saved under its name.
          onClick={() =>
            rename(own.find(({ id }) => id === (preset || last))?.name ?? "")
          }
        >
          <Save />
          {t("Save as preset")}
        </button>
        {chosen && (
          <button
            type="button"
            onClick={() =>
              s.undoable(
                t("Deleted the preset “{name}”", { name: chosen.name }),
                (p) => {
                  const { publishing } = p;
                  if (publishing?.presets)
                    publishing.presets = publishing.presets.filter(
                      ({ id }) => id !== chosen.id,
                    );
                },
              )
            }
          >
            <Trash2 />
            {t("Delete preset")}
          </button>
        )}
      </div>
    );
  return (
    <form
      className="export-naming"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <label>
        {t("Name of the preset")}
        <input
          autoFocus
          maxLength={100}
          value={name}
          onChange={(e) => rename(e.target.value)}
        />
      </label>
      <div className="export-others">
        <button className="secondary" disabled={!title || full}>
          {same ? t("Replace preset") : t("Save preset")}
        </button>
        <button type="button" onClick={close}>
          {t("Cancel")}
        </button>
      </div>
      {full && (
        <small>
          {t("A project keeps {n} presets. Delete one first.", {
            n: mostPresets,
          })}
        </small>
      )}
    </form>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="stack">
      <h4 id={id}>{title}</h4>
      {children}
    </section>
  );
}

/** A page of the file: whether to print it, and what it says. */
function PageRow({
  label,
  checked,
  change,
  missing,
  children,
}: {
  label: string;
  checked: boolean;
  change: (on: boolean) => void;
  /** Said when the page would stay out because it has no text. */
  missing?: string;
  /** Fields for people who may write. */
  children?: ReactNode;
}) {
  const [open, show] = useState(false),
    id = useId();
  return (
    <div className="export-page">
      <label className="inline-check">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => change(e.target.checked)}
        />
        {label}
      </label>
      {missing && <small>{missing}</small>}
      {children && (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          aria-label={
            open
              ? t("Done: {name}", { name: label })
              : t("Edit: {name}", { name: label })
          }
          onClick={() => show(!open)}
        >
          {open ? t("Done") : t("Edit")}
        </button>
      )}
      {open && (
        <div id={id} className="stack export-text">
          {children}
        </div>
      )}
    </div>
  );
}

type BookPage = { name: Flag; label: string; texts: TextName[] };
// i18n: label
const front: BookPage[] = [
  { name: "halfTitle", label: "Half title", texts: [] },
  { name: "titlePage", label: "Title page", texts: ["title", "author"] },
  { name: "copyright", label: "Copyright page", texts: ["copyright", "isbn"] },
  { name: "dedication", label: "Dedication", texts: ["dedication"] },
  { name: "epigraph", label: "Epigraph", texts: ["epigraph"] },
  { name: "contents", label: "Contents page", texts: [] },
];
// i18n: label
const back: BookPage[] = [
  {
    name: "acknowledgements",
    label: "Acknowledgements",
    texts: ["acknowledgements"],
  },
  { name: "about", label: "About the author", texts: ["about"] },
  { name: "alsoBy", label: "Other books by the author", texts: ["alsoBy"] },
];

/** Every choice for a file, with its first pages next to them. */
export function ExportBuilder({
  s,
  choices,
  back: leave,
}: {
  s: Studio;
  choices: Choices;
  back: () => void;
}) {
  const { options, change } = choices,
    { acts } = s.p;
  const writer = s.user.role !== "viewer";
  const [parts, pick] = useState(() => {
    const last = rememberedParts();
    // Scenes that were deleted since then don't count.
    return last && partsOf(acts, chosenIn(acts, last));
  });
  const [picking, open] = useState(false),
    [view, turn] = useState<"options" | "preview">("options");
  const saving = useSaving(s);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  useEffect(() => rememberOptions(options), [options]);
  useEffect(() => rememberParts(parts), [parts]);

  const total = chosenIn(
      acts,
      acts.map(({ id }) => id),
    ).size,
    count = parts ? chosenIn(acts, parts).size : total;
  const allowed = (name: Choice | Flag) => applies(name, options);
  const select = <N extends Choice>(
    name: N,
    label: string,
    names: Record<ExportOptions[N], string>,
    order = Object.keys(names) as ExportOptions[N][],
  ) =>
    allowed(name) && (
      <label>
        {label}
        <select
          value={options[name]}
          onChange={(e) => change({ [name]: e.target.value })}
        >
          {order.map((value) => (
            <option key={value} value={value}>
              {t(names[value])}
            </option>
          ))}
        </select>
      </label>
    );
  const check = (name: Flag, label: string) =>
    allowed(name) && (
      <label className="inline-check">
        <input
          type="checkbox"
          checked={!!options[name]}
          onChange={(e) => change({ [name]: e.target.checked })}
        />
        {label}
      </label>
    );
  const fields = (names: TextName[]) =>
    names.map((name) => <TextField key={name} s={s} name={name} />);
  const page = ({ name, label, texts }: BookPage) =>
    allowed(name) && (
      <PageRow
        key={name}
        label={t(label)}
        checked={!!options[name]}
        change={(on) => change({ [name]: on })}
        missing={
          texts.length && !texts.some((x) => textOf(s.p, x).trim())
            ? t("No text yet")
            : undefined
        }
      >
        {writer && texts.length ? fields(texts) : undefined}
      </PageRow>
    );
  const finished = allowed("titlePage"),
    { format } = options;
  const names = <T extends Record<string, { name: string }>>(list: T) =>
    Object.fromEntries(
      Object.entries(list).map(([key, { name }]) => [key, name]),
    ) as Record<keyof T, string>;
  return (
    <div className="export-builder" data-view={view}>
      <div className="export-head">
        <button type="button" onClick={leave}>
          <ArrowLeft />
          {t("Back")}
        </button>
        <h3 ref={heading} tabIndex={-1}>
          {t("Options and preview")}
        </h3>
        <div className="export-views">
          <button
            type="button"
            aria-pressed={view === "options"}
            onClick={() => turn("options")}
          >
            {t("Options")}
          </button>
          <button
            type="button"
            aria-pressed={view === "preview"}
            onClick={() => turn("preview")}
          >
            {t("Preview")}
          </button>
        </div>
      </div>
      <div className="export-form stack">
        <Part title={t("File")}>
          <PresetField s={s} choices={choices} />
          {writer && <Presets s={s} choices={choices} />}
          <div className="export-choices">
            <FormatField choices={choices} />
            {select(
              "page",
              t("Page size"),
              names(pageSizes),
              papersOf(format) as ExportOptions["page"][],
            )}
            {select("style", t("Style"), styles)}
          </div>
        </Part>
        <Part title={t("Chapters and scenes")}>
          <div className="export-page">
            <p role="status">
              {!parts
                ? t("The whole book")
                : count
                  ? t("{count} of {total} scenes", { count, total })
                  : t("Nothing is chosen")}
            </p>
            <button
              type="button"
              aria-expanded={picking}
              onClick={() => open(!picking)}
            >
              {picking ? t("Close the list") : t("Choose chapters")}
            </button>
          </div>
          {picking && <ExportScenes acts={acts} parts={parts} change={pick} />}
        </Part>
        {(allowed("font") || allowed("heading") || allowed("numbers")) && (
          <Part title={t("Text")}>
            <div className="export-choices">
              {select("font", t("Font"), fonts)}
              {select("spacing", t("Line spacing"), spacings)}
              {select("heading", t("Chapter headings"), headings)}
              {select("mark", t("Between scenes"), marks)}
            </div>
            <div className="export-checks">
              {check("titles", t("Scene titles"))}
              {check("numbers", t("Scene numbers"))}
              {check("mirror", t("Margins for a bound book"))}
              {may(s, "comment") && check("comments", t("Comments"))}
            </div>
          </Part>
        )}
        {finished ? (
          <>
            <Part title={t("Before the story")}>
              {allowed("cover") && (
                <PageRow
                  label={t("Cover")}
                  checked={options.cover}
                  change={(cover) => change({ cover })}
                  missing={
                    s.p.publishing?.cover ? undefined : t("No picture yet")
                  }
                >
                  {writer ? <CoverField s={s} /> : undefined}
                </PageRow>
              )}
              {front.map(page)}
            </Part>
            <Part title={t("After the story")}>{back.map(page)}</Part>
          </>
        ) : (
          writer &&
          format !== "markdown" && (
            <Part title={t("First page")}>
              {fields(
                format === "screenplay"
                  ? [
                      "title",
                      "credit",
                      "author",
                      "source",
                      "contact",
                      "copyright",
                      "draft",
                    ]
                  : ["title", "author", "contact"],
              )}
            </Part>
          )
        )}
      </div>
      <div className="export-side">
        <ExportPreview s={s} options={options} parts={parts} />
      </div>
      <div className="export-foot">
        <button
          type="button"
          className="primary"
          disabled={saving.busy || !count}
          onClick={() => void saving.save(options, parts)}
        >
          <Download />
          {t("Download {name}", { name: t(formats[format].name) })}
        </button>
        <SaveResult {...saving} />
      </div>
    </div>
  );
}
