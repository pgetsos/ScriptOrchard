import { ChevronLeft, ChevronRight, Play, type LucideIcon } from "lucide-react";

export function Sections({
  name,
  items,
  icons,
  groups,
  value,
  select,
}: {
  name: string;
  items: string[];
  groups?: Record<string, string>;
  icons?: Record<string, LucideIcon>;
  value: string;
  select: (value: string) => void;
}) {
  const index = items.indexOf(value);
  const blocks: { name: string; items: string[] }[] = [];
  for (const item of items) {
    if (!blocks.length || groups?.[item])
      blocks.push({ name: groups?.[item] || "", items: [] });
    blocks.at(-1)!.items.push(item);
  }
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
        {groups
          ? blocks.map((b) => (
              <div
                key={b.name}
                className="game-group"
                role="group"
                aria-label={b.name}
              >
                <small>{b.name}</small>
                {b.items.map(tab)}
              </div>
            ))
          : items.map(tab)}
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
