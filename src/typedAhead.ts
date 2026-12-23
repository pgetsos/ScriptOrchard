// A window with a field can take a moment to arrive. What somebody types until
// then is meant for that field, and must not land in the text behind it.

let typed = "",
  stop = () => {};

/** Holds back typing until the window calls typedAhead or something else opens. */
export function holdTyping() {
  const key = (e: KeyboardEvent) => {
    if (document.querySelector("dialog[open]")) return stop();
    const command = e.ctrlKey || e.metaKey || e.altKey;
    if (command && !e.getModifierState("AltGraph")) return;
    if (e.key === "Backspace") typed = typed.slice(0, -1);
    else if ([...e.key].length === 1) typed += e.key;
    else if (e.key !== "Enter" && e.key !== "Delete") return;
    e.preventDefault();
    e.stopPropagation();
  };
  stop();
  typed = "";
  const end = () => {
    window.removeEventListener("keydown", key, true);
    // Someone who clicks elsewhere goes on there meanwhile.
    window.removeEventListener("pointerdown", end, true);
  };
  window.addEventListener("keydown", key, true);
  window.addEventListener("pointerdown", end, true);
  stop = end;
  return end;
}
export function typedAhead() {
  stop();
  const text = typed;
  typed = "";
  return text;
}
