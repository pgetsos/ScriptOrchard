import { useEffect, useRef } from "react";

/**
 * Takes the focus when the control that had it has gone, for example because a
 * preview took its place. `state` says what is shown.
 */
export function useLanding<T extends HTMLElement>(state: string) {
  const place = useRef<T>(null),
    was = useRef(state);
  useEffect(() => {
    if (was.current === state) return;
    was.current = state;
    if (document.activeElement === document.body)
      place.current?.focus({ preventScroll: true });
  }, [state]);
  return place;
}
