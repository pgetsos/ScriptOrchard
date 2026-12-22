import { useState, type ComponentProps } from "react";

type Props = Omit<
  ComponentProps<"input">,
  "type" | "value" | "onChange" | "min" | "max"
> & { min?: number; max?: number };
/**
 * A number that can be typed step by step. A lone minus sign or an empty
 * field stays on screen and changes nothing until it is a number. Leaving
 * the field moves a number out of range to the nearest allowed one.
 */
export function NumberField({
  value,
  min = -Infinity,
  max = Infinity,
  onBlur,
  ...rest
}: Props &
  (
    | {
        /** Clearing the field stores nothing. */
        optional: true;
        value: number | undefined;
        onChange: (value: number | undefined) => void;
      }
    | {
        optional?: false;
        value: number;
        onChange: (value: number) => void;
      }
  )) {
  const { optional, onChange, ...input } = rest;
  // Typed text belongs to one stored value. Undo and other writers win.
  const [draft, type] = useState<{ text: string; stored?: number }>();
  const save = onChange as (value: number | undefined) => void;
  const read = (text: string) => {
    const number = text.trim() ? Number(text) : NaN;
    return Number.isFinite(number) ? number : undefined;
  };
  return (
    <input
      {...input}
      type="number"
      min={Number.isFinite(min) ? min : undefined}
      max={Number.isFinite(max) ? max : undefined}
      value={draft && draft.stored === value ? draft.text : (value ?? "")}
      onChange={(e) => {
        const text = e.target.value;
        // Browsers give no text for "-", so ask if it is really empty.
        const empty = !text && !e.target.validity.badInput;
        const number = read(text);
        const valid = number !== undefined && number >= min && number <= max;
        const next = valid ? number : empty && optional ? undefined : value;
        type({ text, stored: next });
        if (next !== value) save(next);
      }}
      onBlur={(e) => {
        const number = read(e.target.value);
        type(undefined);
        // The browser keeps a lone minus sign unless the text is replaced.
        if (e.target.validity.badInput) e.target.value = String(value ?? "");
        else if (number !== undefined) {
          const near = Math.min(max, Math.max(min, number));
          if (near !== value) save(near);
        }
        onBlur?.(e);
      }}
    />
  );
}
