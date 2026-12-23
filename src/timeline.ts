import type { Project } from "../shared/model.ts";

// The order of events on the story timeline. Events sort by their day or date
// until someone moves one by hand. From then on each has a place of its own.

export type Event = NonNullable<Project["events"]>[number];

/** Order of `when` values: real dates by date, "Day 2"/"Day 10" by number. */
export function compareWhen(a: string, b: string) {
  const da = Date.parse(a),
    db = Date.parse(b);
  if (!isNaN(da) && !isNaN(db) && /\d{3,4}/.test(a) && /\d{3,4}/.test(b))
    return da - db;
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}
const byHand = (events: Event[]) =>
  events.length > 0 && events.every((e) => e.order != null);
export function sortEvents(events: Event[]) {
  const manual = byHand(events);
  return [...events].sort((a, b) =>
    manual ? a.order! - b.order! : compareWhen(a.when, b.when),
  );
}
/** What a date can be compared with. "Three years ago" only has its place. */
function dateKind(when: string) {
  if (!/\d/.test(when)) return undefined;
  return /\d{3,4}/.test(when) && !isNaN(Date.parse(when))
    ? "date"
    : when.match(/^\D*/)![0].trim().toLowerCase();
}
/** Whether events were moved to places their dates would not give them. */
export function outOfDateOrder(events: Event[]) {
  if (!byHand(events)) return false;
  const latest = new Map<string, string>();
  return sortEvents(events).some(({ when }) => {
    const kind = dateKind(when);
    if (kind === undefined) return false;
    const before = latest.get(kind);
    latest.set(kind, when);
    return before !== undefined && compareWhen(before, when) > 0;
  });
}
export function sortByDate(p: Project) {
  for (const e of p.events || []) delete e.order;
}
function number(p: Project, list: Event[]) {
  list.forEach((e, i) => {
    p.events!.find((x) => x.id === e.id)!.order = i;
  });
}
/** Swap an event with its neighbour, fixing an explicit order first. */
export function shiftEvent(p: Project, key: string, by: -1 | 1) {
  const list = sortEvents(p.events || []);
  const i = list.findIndex((e) => e.id === key),
    j = i + by;
  if (i >= 0 && j >= 0 && j < list.length)
    [list[i], list[j]] = [list[j], list[i]];
  number(p, list);
}
/**
 * Among events arranged by hand, puts one with a new or changed date after
 * the last event that is not later. Others keep their places.
 */
export function placeByDate(p: Project, key: string) {
  const event = p.events?.find((e) => e.id === key);
  if (!event) return;
  const others = p.events!.filter((e) => e !== event);
  if (!byHand(others)) return;
  const list = sortEvents(others);
  const after = list.findLastIndex((e) => compareWhen(e.when, event.when) <= 0);
  list.splice(after + 1, 0, event);
  number(p, list);
}
