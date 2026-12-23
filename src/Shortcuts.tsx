import { useEffect, useState, type KeyboardEvent } from "react";
import { changeDesk, record, resetKeys, useDesk } from "./desk";
import { comboOf, composing, keyLabel } from "./keys";
import { actionNames, actions, shortcutProblem, type Action } from "./bindings";
import "./desk.css";
import { t } from "./i18n";

/** Every shortcut that can be changed. Select one, then press the new keys. */
export function Shortcuts({ game }: { game: boolean }) {
  const { keys } = useDesk();
  const [editing, edit] = useState<Action | "">(""),
    [error, setError] = useState<{ name?: Action; text: string }>({ text: "" });
  const fail = (text: string, name?: Action) => setError({ name, text });
  const shown = actionNames.filter((name) => game || name !== "game");
  useEffect(() => {
    record(!!editing);
    return () => void record(false);
  }, [editing]);
  function save(name: Action, combo: string) {
    changeDesk({
      [name]: combo === actions[name][1] ? undefined : combo,
      // A shortcut of a hidden page gives way.
      ...(!game && combo && keys.game === combo ? { game: "" } : {}),
    });
    edit("");
    fail("");
  }
  function press(name: Action, e: KeyboardEvent) {
    if (editing !== name || composing(e.nativeEvent)) return;
    const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
    // Tab leaves the button as usual.
    if (e.key === "Tab" && plain) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape" && plain) {
      edit("");
      return fail("");
    }
    if ((e.key === "Backspace" || e.key === "Delete") && plain)
      return save(name, "");
    const combo = comboOf(e.nativeEvent);
    if (!combo) return;
    const problem = shortcutProblem(combo, name, keys, shown);
    if (problem) fail(problem, name);
    else save(name, combo);
  }
  return (
    <section className="shortcuts" aria-labelledby="shortcuts-title">
      <h4 id="shortcuts-title">{t("Keyboard shortcuts")}</h4>
      <small id="shortcuts-help">
        {t(
          "Select a shortcut and press the new keys. Backspace removes it and Escape keeps it. They work by letter on any keyboard layout.",
        )}
      </small>
      <table>
        <thead className="sr-only">
          <tr>
            <th scope="col">{t("Action")}</th>
            <th scope="col">{t("Shortcut")}</th>
            <th scope="col">{t("Default")}</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((name) => {
            const [title, usual] = actions[name],
              combo = keys[name],
              active = editing === name;
            return (
              <tr key={name}>
                <th scope="row">
                  {t(title)}
                  {error.text && error.name === name && (
                    <small role="alert">{error.text}</small>
                  )}
                </th>
                <td>
                  <button
                    type="button"
                    className="shortcut-keys"
                    aria-label={
                      active
                        ? t("{action} shortcut: press new keys", {
                            action: t(title),
                          })
                        : combo
                          ? t("{action} shortcut: {keys}", {
                              action: t(title),
                              keys: keyLabel(combo),
                            })
                          : t("{action} shortcut: none", { action: t(title) })
                    }
                    aria-describedby="shortcuts-help"
                    aria-pressed={active}
                    onClick={(e) => {
                      // Safari leaves the focus where it was.
                      e.currentTarget.focus();
                      fail("");
                      edit(active ? "" : name);
                    }}
                    onBlur={() => active && edit("")}
                    onKeyDown={(e) => press(name, e)}
                  >
                    {active ? t("Press keys…") : keyLabel(combo) || t("None")}
                  </button>
                </td>
                <td>
                  {combo !== usual && (
                    <button
                      type="button"
                      aria-label={t("Use {keys} for {action} again", {
                        keys: keyLabel(usual),
                        action: t(title),
                      })}
                      onClick={() => {
                        const problem = shortcutProblem(
                          usual,
                          name,
                          keys,
                          shown,
                        );
                        if (problem) fail(problem, name);
                        else save(name, usual);
                      }}
                    >
                      {t("Reset")}
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <button
        type="button"
        onClick={() => {
          resetKeys();
          fail("");
        }}
      >
        {t("Reset shortcuts")}
      </button>
    </section>
  );
}
