import { useId, useRef, useState } from "react";
import { languageTag } from "../shared/localization";
import type { Studio } from "./store";
import { Group } from "./ui";
import { compare, languageName } from "./dates";
import { t } from "./i18n";

const common =
  "ar bg ca cs da de el en-GB en-US es fa fi fr he hi hr hu id it ja ko lt lv nb nl pl pt-BR pt-PT ro ru sk sl sr sv th tr uk ur vi zh-Hans zh-Hant".split(
    " ",
  );

/** The language a project is written in. Without one, exports look at the text. */
export function ManuscriptLanguage({ s }: { s: Studio }) {
  const { language = "" } = s.p;
  const [other, type] = useState<string>();
  const [wrong, warn] = useState(false);
  const problem = useId();
  const list = useRef<HTMLSelectElement>(null);
  const disabled = s.user.role === "viewer";
  const codes = [...new Set([...common, ...(language ? [language] : [])])];
  /** The form goes away, so the keyboard returns to the list. */
  function back() {
    type(undefined);
    warn(false);
    list.current?.focus();
  }
  function choose(code: string) {
    back();
    s.update((copy) => {
      if (code) copy.language = code;
      else delete copy.language;
    });
  }
  return (
    <Group
      name="language"
      title={t("Manuscript language")}
      hint={t(
        "Sets the direction of the text, hyphenation and screen reader voice, the words that exports add, and the first language to proofread in.",
      )}
    >
      <label>
        {t("Language")}
        <select
          ref={list}
          value={other === undefined ? language : "other"}
          disabled={disabled}
          onChange={(e) =>
            e.target.value === "other" ? type("") : choose(e.target.value)
          }
        >
          <option value="">{t("Automatic")}</option>
          {codes
            .map((code) => ({ code, name: languageName(code) }))
            .sort((a, b) => compare(a.name, b.name))
            .map(({ code, name }) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          <option value="other">{t("Another language…")}</option>
        </select>
      </label>
      {other !== undefined && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            const code = languageTag(other);
            // The longest code that a project can hold.
            if (code && code.length <= 35) choose(code);
            else warn(true);
          }}
        >
          <label>
            {t("Language code")}
            <input
              autoFocus
              value={other}
              // not translated: a code
              placeholder="cy"
              autoCapitalize="none"
              spellCheck={false}
              aria-invalid={wrong}
              aria-describedby={problem}
              onChange={(e) => {
                type(e.target.value);
                warn(false);
              }}
            />
          </label>
          <small id={problem} role={wrong ? "alert" : undefined}>
            {wrong
              ? t(
                  "This is not a language code. Try cy for Welsh or sr-Latn for Serbian in Latin letters.",
                )
              : t(
                  "For example cy for Welsh, or sr-Latn for Serbian in Latin letters.",
                )}
          </small>
          <div className="buttons">
            <button type="button" onClick={back}>
              {t("Cancel")}
            </button>
            <button className="primary">{t("Use this language")}</button>
          </div>
        </form>
      )}
    </Group>
  );
}
