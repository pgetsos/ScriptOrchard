import { useRef, useState } from "react";
import { ArrowRight, Plus, Sparkles, Upload } from "lucide-react";
import type { Game, Line } from "../../shared/model";
import { freshGame, isAuto } from "../../shared/game";
import {
  applyTranslations,
  languageTag,
  planImport,
  type TranslationPlan,
} from "../../shared/localization";
import { approve, review } from "../../shared/production";
import type { Studio } from "../store";
import { notify } from "../ui";
import { Virtual } from "../Virtual";
import type { Edit } from "./edit";
import { SpeakerNames } from "./SpeakerNames";
import { TranslationImport } from "./TranslationImport";
import { useLanding } from "./useLanding";
import "./formats.css";
/** Kept by the Game page, so the filters survive a visit to another tab. */
export function useTranslationView() {
  const [translationSearch, searchTranslations] = useState(""),
    [translationFilter, showTranslations] = useState("All"),
    [editingTranslation, focusTranslation] = useState(""),
    [lang, locale] = useState("fr");
  const [incoming, setIncoming] = useState<{
    name: string;
    plan: TranslationPlan;
  }>();
  const [importError, setImportError] = useState("");
  return {
    translationSearch,
    searchTranslations,
    translationFilter,
    showTranslations,
    editingTranslation,
    focusTranslation,
    lang,
    locale,
    incoming,
    setIncoming,
    importError,
    setImportError,
  };
}
export function Localization({
  s,
  g,
  view,
  title,
  edit,
  open,
  add,
}: {
  s: Studio;
  g: Game;
  view: ReturnType<typeof useTranslationView>;
  title: (scene: string) => string;
  edit: Edit;
  open: (l: Line) => void;
  add: () => void;
}) {
  const viewer = s.user.role === "viewer";
  const {
    translationSearch,
    searchTranslations,
    translationFilter,
    showTranslations,
    editingTranslation,
    focusTranslation,
    lang: typed,
    locale,
    incoming,
    setIncoming,
    importError,
    setImportError,
  } = view;
  const csvPicker = useRef<HTMLInputElement>(null);
  const opener = useLanding<HTMLButtonElement>(incoming ? "preview" : "");
  const translations = g.lines.flatMap((parent) =>
    [parent, ...parent.choices.filter((c) => !isAuto(c, parent))].map(
      (item) => ({ item, parent }),
    ),
  );
  const languages = [
    ...new Set(
      translations.flatMap(({ item }) => Object.keys(item.translations)),
    ),
  ];
  const lang = languageTag(typed, languages),
    valid = !!lang;
  const term = translationSearch.trim().toLowerCase();
  const results = translations.filter(({ item, parent }) => {
    if (item.id === editingTranslation) return true;
    if (translationFilter !== "All" && review(item, lang) !== translationFilter)
      return false;
    if (!term) return true;
    return [
      parent.speaker,
      parent.entry,
      title(parent.scene),
      item.text,
      item.id,
    ]
      .join(" ")
      .toLowerCase()
      .includes(term);
  });
  return (
    <div className="stack translations">
      <div className="translation-controls">
        <label>
          Language code
          <input
            list="languages"
            value={typed}
            onChange={(e) => locale(e.target.value)}
          />
        </label>
        <datalist id="languages">
          {languages.map((x) => (
            <option key={x}>{x}</option>
          ))}
        </datalist>
        <label>
          Find source
          <input
            type="search"
            placeholder="Speaker, scene, key or line"
            value={translationSearch}
            onChange={(e) => searchTranslations(e.target.value)}
          />
        </label>
        <label>
          Show translations
          <select
            value={translationFilter}
            onChange={(e) => showTranslations(e.target.value)}
          >
            <option value="All">All</option>
            <option value="Missing">Missing</option>
            <option value="Review">Needs review</option>
            <option>Approved</option>
          </select>
        </label>
        <button
          ref={opener}
          disabled={viewer || !g.lines.length}
          onClick={() => csvPicker.current?.click()}
        >
          <Upload />
          Import translations
        </button>
        <input
          ref={csvPicker}
          hidden
          aria-label="Translated file"
          type="file"
          accept=".csv,.tsv,.txt,.xlsx,.xlf,.xliff,.po,text/csv"
          onChange={async (e) => {
            const input = e.currentTarget,
              file = input.files?.[0];
            input.value = "";
            if (!file) return;
            setImportError("");
            setIncoming(undefined);
            try {
              const { largestFile, readTranslations } =
                await import("../../shared/translation/files");
              if (file.size > largestFile)
                throw Error("Choose a file under 32 MiB.");
              const bytes = new Uint8Array(await file.arrayBuffer());
              const plan = planImport(
                s.latest.current.game || freshGame(),
                readTranslations(bytes, lang),
              );
              setIncoming({ name: file.name, plan });
            } catch (err) {
              setImportError((err as Error).message);
            }
          }}
        />
      </div>
      {importError && (
        <p role="alert" className="rule-missing">
          {importError}
        </p>
      )}
      {incoming && (
        <TranslationImport
          key={incoming.name}
          name={incoming.name}
          plan={incoming.plan}
          readOnly={viewer}
          cancel={() => setIncoming(undefined)}
          apply={(changes) => {
            let applied = 0;
            s.undoable(
              "Imported " +
                changes.length +
                (changes.length === 1 ? " translation" : " translations"),
              (p) => {
                applied = applyTranslations((p.game ??= freshGame()), {
                  changes,
                });
              },
            );
            if (applied < changes.length)
              notify(
                changes.length -
                  applied +
                  " translations changed after the preview and were kept as they are.",
              );
            setIncoming(undefined);
          }}
        />
      )}
      <small role="status">
        {valid
          ? translations.filter(({ item }) => item.translations[lang]?.trim())
              .length +
            " / " +
            translations.length +
            " translated"
          : "Use a language code such as el, en or pt-BR."}
      </small>
      <SpeakerNames g={g} lang={lang} viewer={viewer} edit={edit} />
      {results.length === 0 &&
        (translations.length ? (
          <p>No lines match these filters.</p>
        ) : (
          <button onClick={add} disabled={s.user.role === "viewer"}>
            <Plus />
            New dialogue
          </button>
        ))}
      <Virtual
        items={results}
        itemKey={({ item }) => item.id}
        label="Translations"
        estimate={250}
        gap={14}
      >
        {({ item: l, parent }) => (
          <section id={"record-" + l.id}>
            <div className="flow">
              <strong>
                {"speaker" in l ? l.speaker || "Narration" : "Player"}
              </strong>
              <small className="grow">
                {title(parent.scene)} {parent.entry && " · " + parent.entry}
              </small>
              <button onClick={() => open(parent)}>
                {viewer ? "Open source" : "Edit source"}
                <ArrowRight />
              </button>
            </div>
            <p>{l.text}</p>
            <div className="flow">
              <small>{review(l, lang)}</small>
              <button
                disabled={
                  s.user.role === "viewer" ||
                  !valid ||
                  !l.text.trim() ||
                  review(l, lang) !== "Review"
                }
                onClick={() =>
                  edit((game) =>
                    approve(
                      game.lines
                        .flatMap((n) => [n, ...n.choices])
                        .find((x) => x.id === l.id)!,
                      lang,
                    ),
                  )
                }
              >
                Approve translation
              </button>
            </div>
            {l.translations[lang] && l.translatedFrom?.[lang] !== l.text && (
              <small role="status">
                {l.translatedFrom?.[lang] === undefined
                  ? "Source version unknown"
                  : "Source changed"}{" "}
                · review translation
              </small>
            )}
            <button
              disabled={viewer || !valid || !l.text.trim()}
              onClick={() => {
                const find = (game?: Game) =>
                  game?.lines
                    .flatMap((n) => [n, ...n.choices])
                    .find((x) => x.id === l.id);
                s.compose({
                  title: "Localize dialogue",
                  scene: parent.scene || s.row.scene.id,
                  instruction:
                    "Adapt the source into " +
                    lang +
                    ". Return only the localized line. Keep variables, markup and names unchanged. Preserve character voice, comic timing and intent. Adapt wordplay idiomatically.\nSpeaker: " +
                    ("speaker" in l ? l.speaker : "Player") +
                    "\nContext: " +
                    [parent.text, parent.emotion, parent.direction].join(" ") +
                    "\nSource: " +
                    l.text,
                  accept: (raw) => {
                    const live = find(s.latest.current.game);
                    if (
                      !live ||
                      live.text !== l.text ||
                      live.translations[lang] !== l.translations[lang]
                    )
                      throw Error(
                        "The source or translation changed. Try again.",
                      );
                    edit((game) => {
                      find(game)!.translations[lang] = raw.trim();
                      (find(game)!.translatedFrom ??= {})[lang] = l.text;
                    });
                  },
                });
              }}
            >
              <Sparkles />
              Localize with AI
            </button>
            <textarea
              disabled={!valid}
              readOnly={viewer}
              aria-label={"Translation " + l.id}
              onFocus={() => focusTranslation(l.id)}
              onBlur={() => focusTranslation("")}
              value={l.translations[lang] || ""}
              onChange={(e) =>
                edit((g) => {
                  const t = g.lines
                    .flatMap((n) => [n, ...n.choices])
                    .find((x) => x.id === l.id)!;
                  t.translations[lang] = e.target.value;
                  (t.translatedFrom ??= {})[lang] = l.text;
                })
              }
            />
          </section>
        )}
      </Virtual>
    </div>
  );
}
