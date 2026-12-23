import { ProviderInfo } from "./Providers";
import { categoryName } from "./categoryNames";
import { scopeName } from "./ContextMeter";
import type { Studio } from "./store";
import { number, plural, t } from "./i18n";

// i18n
const scopes = [
  "Scene",
  "Chapter",
  "Full manuscript",
  "Outline",
  "Outline + scene",
  "None",
];
export const usual = {
  scope: "Scene",
  /** Include Codex entries that the text mentions. */
  auto: true,
  future: false,
  previous: false,
  /** Codex entries and snippets chosen by hand. */
  extra: [] as string[],
  /** Send the request to Workshop, once for each scene of the chapter. */
  propose: false,
  /** How the section itself is shown. */
  open: false,
  query: "",
};
export type Choice = typeof usual;

/** What the assistant gets to read along with a message. */
export function ChatContext({
  s,
  choice,
  change,
  models,
}: {
  s: Studio;
  choice: Choice;
  change: (next: Partial<Choice>) => void;
  /** Connections are looked up again when these change. */
  models: string[];
}) {
  const { p, row } = s;
  const { scope, extra, query } = choice;
  const q = query.trim().toLowerCase();
  const matching = [...p.entries, ...p.snippets]
    .filter(
      (e) =>
        !q ||
        [
          e.title,
          ...("aliases" in e
            ? [...e.aliases, ...e.tags, e.category, categoryName(e.category)]
            : ["snippet", t("snippet")]),
        ]
          .join(" ")
          .toLowerCase()
          .includes(q),
    )
    .sort(
      (a, b) =>
        Number(extra.includes(b.id) || ("always" in b && b.always)) -
        Number(extra.includes(a.id) || ("always" in a && a.always)),
    );
  const shown = matching.slice(0, 60);
  const check = (name: "auto" | "future" | "previous" | "propose") => ({
    type: "checkbox",
    checked: choice[name],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
      change({ [name]: e.target.checked }),
  });
  return (
    <details
      className="context"
      open={choice.open}
      onToggle={(e) => change({ open: e.currentTarget.open })}
    >
      <summary>
        {t("Context")} · {scopeName(scope)}{" "}
        {extra.length ? " + " + number(extra.length) : ""}
      </summary>
      <small>
        {t("Chapter {n}", { n: row.n })} · {t("Scene {n}", { n: row.si + 1 })}
      </small>
      <select
        aria-label={t("Scope")}
        value={scope}
        onChange={(e) => change({ scope: e.target.value })}
      >
        {scopes.map((x) => (
          <option key={x} value={x}>
            {scopeName(x)}
          </option>
        ))}
      </select>
      <label>
        <input {...check("auto")} />
        {t("Include matching Codex entries")}
      </label>
      {s.user.role === "owner" && (
        <label>
          <input {...check("propose")} />
          {t("Propose revisions across this chapter in Workshop")}
        </label>
      )}
      {scope !== "Full manuscript" && (
        <label>
          <input {...check("future")} />
          {t("Include future scenes in chapter or outline")}
        </label>
      )}
      <label>
        <input {...check("previous")} />
        {t("Include previous summary")}
      </label>
      <ProviderInfo key={models.join(",")} compact />
      <input
        type="search"
        aria-label={t("Filter references")}
        placeholder={t("Find Codex entries and snippets")}
        value={query}
        onChange={(e) => change({ query: e.target.value })}
      />
      <div
        className="reference-picker"
        role="group"
        aria-label={t("References")}
      >
        {shown.map((e) => {
          const always = "always" in e && e.always;
          return (
            <label key={e.id}>
              <input
                type="checkbox"
                checked={always || extra.includes(e.id)}
                disabled={always}
                onChange={(ev) =>
                  change({
                    extra: ev.target.checked
                      ? [...extra, e.id]
                      : extra.filter((k) => k !== e.id),
                  })
                }
              />
              {e.title || t("Untitled snippet")}
              {always ? " · " + t("always") : ""}
              {"aliases" in e ? "" : " · " + t("snippet")}
            </label>
          );
        })}
        {!matching.length && <small>{t("No matching references.")}</small>}
      </div>
      {matching.length > shown.length && (
        <small>
          {t("Showing {shown} of {total}. Type to narrow the list.", {
            shown: shown.length,
            total: matching.length,
          })}
        </small>
      )}
      {extra.length > 0 && (
        <button type="button" onClick={() => change({ extra: [] })}>
          {plural(extra.length, {
            one: "Clear {n} reference",
            other: "Clear {n} references",
          })}
        </button>
      )}
    </details>
  );
}
