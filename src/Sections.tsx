import { useEffect, useRef } from "react";
import { ChevronLeft, ChevronRight, Play, type LucideIcon } from "lucide-react";

export function Sections({
  name,
  items: all,
  icons,
  groups,
  value,
  select,
  has = () => true,
}: {
  name: string;
  items: string[];
  groups?: Record<string, string>;
  icons?: Record<string, LucideIcon>;
  value: string;
  select: (value: string) => void;
  /** Leaves out items that have nothing for this person. */
  has?: (item: string) => boolean;
}) {
  const every: { name: string; items: string[] }[] = [];
  for (const item of all) {
    if (!every.length || groups?.[item])
      every.push({ name: groups?.[item] || "", items: [] });
    if (has(item)) every.at(-1)!.items.push(item);
  }
  const blocks = every.filter((b) => b.items.length);
  const items = blocks.flatMap((b) => b.items);
  const index = items.indexOf(value);
  const last = useRef<Record<string, string>>({});
  const active = blocks.find((b) => b.items.includes(value));
  const block = active?.name;
  useEffect(() => {
    if (block !== undefined) last.current[block] = value;
  }, [value, block]);
  function tab(t: string) {
    const Icon = icons?.[t] ?? (t === "Play" ? Play : null);
    return (
      <button key={t} aria-pressed={value === t} onClick={() => select(t)}>
        {Icon && <Icon aria-hidden="true" />}
        {t}
      </button>
    );
  }
  const option = (item: string) => <option key={item}>{item}</option>;
  return (
    <>
      <div
        className="flow tabs section-list"
        role="group"
        aria-label={name + " sections"}
      >
        {groups && active ? (
          <>
            <div
              className="activity-switch"
              role="group"
              aria-label="Game activity"
            >
              {blocks.map((b) => (
                <button
                  key={b.name}
                  aria-pressed={b === active}
                  onClick={() => select(last.current[b.name] || b.items[0])}
                >
                  {b.name}
                </button>
              ))}
            </div>
            <div
              className="activity-tools"
              role="group"
              aria-label={active.name + " tools"}
            >
              {active.items.map(tab)}
            </div>
          </>
        ) : (
          items.map(tab)
        )}
      </div>
      <div className="section-picker">
        <button
          aria-label={"Previous " + name.toLowerCase() + " section"}
          disabled={index <= 0}
          onClick={() => select(items[index - 1])}
        >
          <ChevronLeft />
        </button>
        <select
          aria-label={name + " section"}
          value={value}
          onChange={(event) => select(event.currentTarget.value)}
        >
          {groups
            ? blocks.map((b) => (
                <optgroup key={b.name} label={b.name}>
                  {b.items.map(option)}
                </optgroup>
              ))
            : items.map(option)}
        </select>
        <button
          aria-label={"Next " + name.toLowerCase() + " section"}
          disabled={index >= items.length - 1}
          onClick={() => select(items[index + 1])}
        >
          <ChevronRight />
        </button>
      </div>
    </>
  );
}
