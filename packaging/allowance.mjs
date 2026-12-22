// Counts the subscription prompts this computer sends in a day, whoever asks
// for them, and holds them back when the owner pauses or the limit is reached.
import { atomicJson, savedJson } from "./updates.mjs";

const day = (date) =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()].join("-");
const refuse = (message) =>
  Object.assign(Error(message), { expose: true, code: "ALLOWANCE" });

export function dailyLimit(value) {
  const limit = Number(value || 0);
  if (!Number.isSafeInteger(limit) || limit < 0 || limit > 100000)
    throw Error("Set dailyPrompts to a whole number. 0 means no limit.");
  return limit;
}
/** `changed` hears every new count or pause. The file outlives a restart. */
export function createAllowance({
  file,
  limit = 0,
  changed = () => {},
  now = () => new Date(),
}) {
  const saved = savedJson(file);
  let paused = saved.paused === true,
    date = String(saved.date),
    used = Number.isSafeInteger(saved.used) && saved.used > 0 ? saved.used : 0;
  function info() {
    // The count starts again at local midnight.
    if (date !== day(now())) {
      date = day(now());
      used = 0;
    }
    return { used, limit, paused };
  }
  function save() {
    try {
      atomicJson(file, { date, used, paused });
    } catch {
      // A full disk must not stop the writer. The count then lasts until exit.
      console.warn("Could not save the prompt count.");
    }
    changed(info());
  }
  return {
    info,
    /** Call before each prompt. A failed prompt counts: the plan may too. */
    take() {
      info();
      if (paused)
        throw refuse(
          "Subscription prompts are paused on the bridge computer. Resume them in the bridge menu or under Connect AI.",
        );
      if (limit && used >= limit)
        throw refuse(
          "The daily limit of " +
            limit +
            " prompts is reached. It resets at midnight on the bridge computer.",
        );
      used++;
      save();
    },
    pause(value) {
      info();
      paused = value === true;
      save();
      return info();
    },
  };
}
/** One line for the tray menu. */
export function describe({ used, limit, paused } = {}) {
  if (used === undefined) return "";
  return (
    (paused ? "Paused · " : "") +
    (limit
      ? used + " of " + limit + " subscription prompts today"
      : used +
        (used === 1
          ? " subscription prompt today"
          : " subscription prompts today"))
  );
}
