import { ChevronLeft, ChevronRight, Play } from "lucide-react";

export function Sections({
  name,
  items,
  value,
  select,
}: {
  name: string;
  items: string[];
  value: string;
  select: (value: string) => void;
}) {
  const index = items.indexOf(value);
  return (
    <>
      <div
        className="flow tabs section-list"
        role="group"
        aria-label={name + " sections"}
      >
        {items.map((t) => (
          <button key={t} aria-pressed={value === t} onClick={() => select(t)}>
            {t === "Play" && <Play />}
            {t}
          </button>
        ))}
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
          {items.map((item) => (
            <option key={item}>{item}</option>
          ))}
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
