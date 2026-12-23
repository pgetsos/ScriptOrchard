import { useId, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import "./picker.css";
import { plural, t } from "./i18n";

/** Longer lists get a search field in place of the browser's own menu. */
const SHORT = 100;
/** Rows offered at a time. */
const SHOWN = 50;

type Row = { id: string; text: string };

/**
 * A menu for choosing one item. A long list becomes a field to search in, and
 * nothing is prepared for its rows until it opens.
 */
export function Picker<T>(props: {
  /** The accessible name, also when a label element wraps the menu. */
  label: string;
  /** The chosen id, or "" for none. */
  value: string;
  items: T[];
  itemKey: (item: T) => string;
  text: (item: T, index: number) => string;
  /** More words to search in, for example the text that `text` cuts off. */
  words?: (item: T) => string;
  /** The first row, for choosing nothing. */
  blank?: string;
  /** Shown while nothing is chosen, when that is not a choice. */
  prompt?: string;
  /** Shown when the chosen item no longer exists. */
  missing?: string;
  disabled?: boolean;
  onChange: (id: string) => void;
}) {
  const { label, value, items, itemKey, text, blank, prompt, missing } = props;
  const at = value ? items.findIndex((x) => itemKey(x) === value) : -1;
  if (items.length > SHORT) return <Search {...props} at={at} />;
  const lost = !!value && at < 0;
  return (
    <select
      aria-label={label}
      aria-invalid={(lost && !!missing) || undefined}
      value={value}
      disabled={props.disabled}
      onChange={(e) => props.onChange(e.target.value)}
    >
      {blank !== undefined && <option value="">{blank}</option>}
      {blank === undefined && !value && (
        <option value="" disabled={!prompt}>
          {prompt}
        </option>
      )}
      {lost && (
        <option value={value} disabled>
          {missing ?? t("Missing")}
        </option>
      )}
      {items.map((x, i) => (
        <option key={itemKey(x)} value={itemKey(x)}>
          {text(x, i)}
        </option>
      ))}
    </select>
  );
}

function Search<T>({
  label,
  value,
  items,
  itemKey,
  text,
  words,
  blank,
  prompt,
  missing,
  disabled,
  onChange,
  at,
}: Parameters<typeof Picker<T>>[0] & { at: number }) {
  const list = useId();
  const field = useRef<HTMLInputElement>(null),
    popup = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false),
    // Nothing typed yet offers the rows around the chosen one.
    [typed, type] = useState<string>(),
    [index, point] = useState(-1);
  const rows = open
    ? items.map((x, i) => ({
        id: itemKey(x),
        text: text(x, i),
        words: (text(x, i) + " " + (words?.(x) ?? "")).toLowerCase(),
      }))
    : [];
  const terms = (typed ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const found = terms.length
    ? rows.filter((r) => terms.every((term) => r.words.includes(term)))
    : rows;
  const from =
    typed === undefined
      ? Math.max(0, found.findIndex((r) => r.id === value) - 5)
      : 0;
  const shown: Row[] = found.slice(from, from + SHOWN);
  if (blank !== undefined && !terms.length)
    shown.unshift({ id: "", text: blank });
  const name =
    at >= 0 ? text(items[at], at) : value ? (missing ?? t("Missing")) : blank;

  function show() {
    if (open || disabled) return;
    type(undefined);
    point(-1);
    setOpen(true);
  }
  function choose(id: string) {
    setOpen(false);
    type(undefined);
    if (id !== value) onChange(id);
  }
  function move(step: number) {
    if (!shown.length) return;
    const now = index < 0 ? shown.findIndex((r) => r.id === value) : index;
    point(
      now < 0
        ? step > 0
          ? 0
          : shown.length - 1
        : (now + step + shown.length) % shown.length,
    );
  }

  // The list lies above everything else, so no scrolled panel can cut it off.
  useLayoutEffect(() => {
    const box = popup.current;
    if (!open || !box) return;
    box.showPopover();
    // Keeps the cursor in the field.
    box.addEventListener("mousedown", (e) => e.preventDefault());
    const place = () => {
      const rect = field.current!.getBoundingClientRect();
      const screen = window.visualViewport;
      const bottom = screen ? screen.offsetTop + screen.height : innerHeight;
      const below = bottom - rect.bottom - 12,
        above = rect.top - 12;
      const under = below >= 220 || below >= above;
      const width = Math.min(Math.max(rect.width, 260), innerWidth - 16);
      Object.assign(box.style, {
        width: width + "px",
        left: clamp(rect.left, 8, innerWidth - width - 8) + "px",
        top: under ? rect.bottom + 4 + "px" : "auto",
        bottom: under ? "auto" : innerHeight - rect.top + 4 + "px",
        maxHeight: Math.min(360, Math.max(under ? below : above, 120)) + "px",
      });
    };
    place();
    const moved = (e: Event) => {
      if (!(e.target instanceof Node && box.contains(e.target))) place();
    };
    document.addEventListener("scroll", moved, {
      capture: true,
      passive: true,
    });
    window.addEventListener("resize", place);
    window.visualViewport?.addEventListener("resize", place);
    return () => {
      document.removeEventListener("scroll", moved, { capture: true });
      window.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("resize", place);
    };
  }, [open]);
  useLayoutEffect(() => {
    if (!open) return;
    popup.current
      ?.querySelector(index < 0 ? "[data-chosen]" : `[data-index="${index}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [open, index, typed]);

  return (
    <span
      className="picker"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <input
        ref={field}
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? list : undefined}
        aria-autocomplete="list"
        aria-invalid={(!!value && at < 0 && !!missing) || undefined}
        aria-activedescendant={
          open && shown[index] ? list + "-" + index : undefined
        }
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        placeholder={prompt ?? t("Search {n}", { n: items.length })}
        value={open && typed !== undefined ? typed : (name ?? "")}
        onFocus={(e) => e.currentTarget.select()}
        onClick={show}
        onChange={(e) => {
          setOpen(true);
          type(e.target.value);
          point(e.target.value.trim() ? 0 : -1);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape" && open) {
            e.preventDefault();
            e.stopPropagation();
            setOpen(false);
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (!open) show();
            else if (shown[index]) choose(shown[index].id);
          } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (open) move(e.key === "ArrowDown" ? 1 : -1);
            else show();
          }
        }}
      />
      <ChevronDown aria-hidden="true" />
      {open && (
        <div ref={popup} popover="manual" className="picker-list">
          <div id={list} role="listbox" aria-label={label}>
            {shown.map((r, i) => (
              <button
                key={r.id}
                type="button"
                id={list + "-" + i}
                role="option"
                tabIndex={-1}
                aria-selected={r.id === value}
                data-index={i}
                data-chosen={r.id === value || undefined}
                data-active={i === index || undefined}
                onClick={(e) => {
                  // A label around the field would open the list again.
                  e.preventDefault();
                  choose(r.id);
                }}
              >
                {r.text}
              </button>
            ))}
          </div>
          <small role="status">
            {!found.length
              ? t("Nothing matches.")
              : found.length > SHOWN
                ? t("{shown} of {all}. Type to find others.", {
                    shown: SHOWN,
                    all: found.length,
                  })
                : plural(found.length, {
                    one: "{n} match",
                    other: "{n} matches",
                  })}
          </small>
        </div>
      )}
    </span>
  );
}
const clamp = (n: number, low: number, high: number) =>
  Math.max(low, Math.min(high, n));
