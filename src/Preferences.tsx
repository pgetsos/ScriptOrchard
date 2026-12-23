import { changeDesk, ranges, resetLooks, useDesk, type Looks } from "./desk";
import { useNavigation } from "./navigation";
import { Shortcuts } from "./Shortcuts";
import type { Studio } from "./store";
import { number, t } from "./i18n";

// The values are stored in this browser and read by the style sheets.
// i18n: keys, theme, font, rail, panel
const choices = {
  theme: ["Theme", "System", "Midnight", "Paper", "Forest"],
  font: ["Manuscript font", "Literary", "Sans", "Mono"],
  rail: ["Sidebar position", "Left", "Right"],
  panel: ["Assistant position", "Left", "Right"],
} as const;
// i18n: 0
const sizes = {
  measure: ["Editor width", 10, "px"],
  gutter: ["Side margins", 1, "%"],
  paragraph: ["Paragraph spacing", 0.1, "em"],
  line: ["Line spacing", 0.05, ""],
  width: ["Outline width", 1, "px"],
  chatSize: ["Assistant width", 1, "px"],
} as const;

// i18n
const highlights = ["Off", "Paragraph", "Sentence"];

/** The look of the workspace in this browser, and its shortcuts. */
export function Preferences({ s }: { s: Studio }) {
  const desk = useDesk();
  const navigation = useNavigation(s);
  const change = (patch: Partial<Looks>) => changeDesk(patch);
  const slider = (name: keyof typeof sizes) => {
    const [title, step, unit] = sizes[name];
    return (
      <label key={name}>
        {t(title)} · {number(desk[name])}
        {unit}
        <input
          type="range"
          min={ranges[name][0]}
          max={ranges[name][1]}
          step={step}
          value={desk[name]}
          onChange={(e) => change({ [name]: Number(e.target.value) })}
        />
      </label>
    );
  };
  return (
    <details data-setting="layout">
      <summary>{t("Layout, theme and shortcuts")}</summary>
      <div className="stack">
        {(Object.keys(choices) as (keyof typeof choices)[]).map((name) => {
          const [title, ...options] = choices[name];
          return (
            <label key={name}>
              {t(title)}
              <select
                aria-label={t(name)}
                value={desk[name]}
                onChange={(e) => change({ [name]: e.target.value })}
              >
                {options.map((v) => (
                  <option key={v} value={v}>
                    {t(v)}
                  </option>
                ))}
              </select>
            </label>
          );
        })}
        <label>
          {t("Highlight while writing")}
          <select
            value={desk.highlight}
            onChange={(e) => change({ highlight: e.target.value })}
          >
            {highlights.map((v) => (
              <option key={v} value={v}>
                {t(v)}
              </option>
            ))}
          </select>
        </label>
        {(["measure", "gutter", "paragraph", "line"] as const).map(slider)}
        <label>
          <input
            type="checkbox"
            checked={!navigation.iconsOnly}
            onChange={(e) => navigation.showIconsOnly(!e.target.checked)}
          />
          {t("Show destination names in the desktop sidebar")}
        </label>
        {(["width", "chatSize"] as const).map(slider)}
        <label>
          <input
            type="checkbox"
            checked={desk.tabs}
            onChange={(e) => change({ tabs: e.target.checked })}
          />
          {t("Show scene tabs")}
        </label>
        <button
          onClick={() => {
            resetLooks();
            navigation.reset();
            s.showOutline(true);
          }}
        >
          {t("Reset layout")}
        </button>
        <Shortcuts game={s.gameTools} />
      </div>
    </details>
  );
}
