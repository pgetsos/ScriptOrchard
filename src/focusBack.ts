/**
 * Remembers what has focus now. The function it returns gives focus back once
 * a panel has closed, unless something else has taken it meanwhile.
 */
export function focusBack() {
  const opener = document.activeElement;
  return () => {
    if (document.activeElement !== document.body) return;
    const back =
      opener !== document.body && opener?.isConnected
        ? opener
        : document.getElementById("work-area");
    if (back instanceof HTMLElement) back.focus({ preventScroll: true });
  };
}
