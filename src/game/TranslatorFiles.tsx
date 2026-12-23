import { useMemo, useState } from "react";
import type { Game } from "../../shared/model";
import { languageTag } from "../../shared/localization";
import {
  lossesOf,
  translationFormats,
  writeTranslations,
  type TranslationFormat,
} from "../../shared/translation/files";
import { languagesOf, units } from "../../shared/translation/units";
import { NumberField } from "../NumberField";
import { saveFile } from "../portable";
import type { Studio } from "../store";
import { notify } from "../ui";
import { useTask } from "../useTask";
import { nameInFile } from "./labels";
import { Losses } from "./Losses";
import { t } from "../i18n";

/** Files that translators open in their own programs. */
export function TranslatorFiles({ s, g }: { s: Studio; g: Game }) {
  const known = useMemo(() => languagesOf(g), [g]);
  const [format, setFormat] = useState<TranslationFormat>("xliff20"),
    [typed, setTyped] = useState<string>(),
    [from, setFrom] = useState(s.p.language || "en"),
    [limit, setLimit] = useState(0);
  const { busy, error, run } = useTask();
  const codes = (typed ?? known.join(", ")).split(/[\s,;]+/).filter(Boolean),
    languages = [...new Set(codes.map((code) => languageTag(code, known)))],
    source = languageTag(from);
  const wrong = languages.includes("") || languages.length > 50;
  const ready = !wrong && languages.length > 0 && !!source;
  const wanted = languages.join();
  const losses = useMemo(
    () =>
      lossesOf(
        units(g),
        format,
        {
          title: "",
          source: "",
          languages: wanted.split(",").filter(Boolean),
        },
        t,
      ),
    [g, format, wanted],
  );
  const { extension, table } = translationFormats[format];
  async function download() {
    const scenes = new Map(s.rows.map((r) => [r.scene.id, nameInFile(r)]));
    const write = (list: string[]) =>
      writeTranslations(
        g,
        format,
        {
          title: s.p.title,
          source,
          languages: list,
          ...(limit > 0 ? { limit: Math.round(limit) } : {}),
        },
        (id) => scenes.get(id) ?? "",
      );
    if (table || languages.length === 1) {
      // not translated: the name of a file
      const name = table ? "dialogue" : "dialogue-" + languages[0];
      saveFile(new Blob([write(languages)]), name + "." + extension);
    } else {
      const { zipSync } = await import("fflate");
      const files = languages.map((code) => [
        "dialogue-" + code + "." + extension,
        write([code]),
      ]);
      const zip = zipSync(Object.fromEntries(files));
      saveFile(
        new Blob([new Uint8Array(zip)]),
        "dialogue-" + extension + ".zip",
      );
    }
    notify(t("Translation files downloaded."));
  }
  return (
    <section aria-label={t("Translators")}>
      <h2>{t("Translators")}</h2>
      <p>
        {t(
          "Lines, choices and speaker names with notes on who speaks, where and how. Import the translated file under Localization.",
        )}
      </p>
      <div className="format-options">
        <label>
          {t("File for translators")}
          <select
            value={format}
            onChange={(e) => setFormat(e.target.value as TranslationFormat)}
          >
            {Object.entries(translationFormats).map(([key, { name }]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("Translate into")}
          <input
            placeholder={t("el, pt-BR")}
            value={typed ?? known.join(", ")}
            onChange={(e) => setTyped(e.target.value)}
          />
        </label>
        <label>
          {t("Language of the story")}
          <input value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          {t("Longest translation, 0 for any")}
          <NumberField
            value={limit}
            min={0}
            step={1}
            onChange={(n) => setLimit(n)}
          />
        </label>
      </div>
      {!ready && (
        <small role="status">
          {t(
            "Use language codes such as el, fr or pt-BR, separated by commas.",
          )}
        </small>
      )}
      <Losses losses={losses} />
      {error && <p role="alert">{t(error)}</p>}
      <button
        disabled={!ready || busy || !g.lines.length}
        onClick={() => run(download)}
      >
        {t("Download for translators")}
      </button>
    </section>
  );
}
