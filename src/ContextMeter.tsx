import "./writing-tools.css";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import type { Studio } from "./store";
import { nameMatcher } from "./names";
import { sceneText } from "../shared/text";
import {
  assess,
  localModel,
  requestParts,
  scopeText,
  type RequestShape,
} from "./tokens";

/** A value that follows its input after a pause in changes. */
function useSettled<T>(value: T, ms: number) {
  const [settled, settle] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => settle(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/**
 * Estimated size of a request. The script is rebuilt after a pause in
 * manuscript edits, so typing elsewhere stays fast with large scopes.
 */
export function useEstimate(s: Studio, q: RequestShape) {
  const prompt = useDeferredValue(q.prompt);
  const acts = useSettled(s.p.acts, 700);
  const {
    scene,
    scope,
    auto,
    chat,
    characters,
    lore,
    previous,
    future,
    memory,
  } = q;
  // Callers build the request while rendering, so compare its contents.
  const extra = q.extra.join(",");
  const script = useMemo(
    () => scopeText({ acts }, { scene, scope, future }, sceneText),
    [acts, scene, scope, future],
  );
  const matcher = nameMatcher(s.p.entries);
  const inScript = useMemo(() => matcher.find(script), [matcher, script]);
  return useMemo(() => {
    const mentioned = new Set([...inScript, ...matcher.find(prompt)]);
    const request = {
      scene,
      scope,
      prompt,
      extra: extra ? extra.split(",") : [],
      auto,
      chat,
      characters,
      lore,
      previous,
      future,
      memory,
    };
    return requestParts(s.p, request, script, mentioned);
  }, [
    s.p,
    script,
    inScript,
    matcher,
    prompt,
    scene,
    scope,
    extra,
    auto,
    chat,
    characters,
    lore,
    previous,
    future,
    memory,
  ]);
}

const fmt = (n: number) => n.toLocaleString();

/**
 * Token estimate with a breakdown, warning when the request exceeds the
 * selected model's context window.
 */
export function ContextMeter({
  s,
  request,
  model,
  context,
  note,
  multiplier = 1,
}: {
  s: Studio;
  request: RequestShape;
  model: string;
  context: number;
  note?: string;
  multiplier?: number;
}) {
  const estimate = useEstimate(s, request);
  const total = estimate.total;
  const verdict = assess(total, model, context);
  const of = model
    ? " of " +
      fmt(verdict.limit) +
      (localModel(model) ? " available" : verdict.known ? "" : " (assumed)")
    : "";
  return (
    <details className="context-meter" data-over={verdict.over}>
      <summary>
        ~{fmt(total)} tokens{of}
        {multiplier > 1 ? " per request · " + multiplier + " requests" : ""}
        {verdict.over ? " · too large for " + model : ""}
      </summary>
      <ul aria-label="Estimated tokens by source">
        {estimate.parts.map((p) => (
          <li key={p.label}>
            {p.label}
            {p.detail && p.detail !== "None" ? " (" + p.detail + ")" : ""} · ~
            {fmt(p.tokens)}
          </li>
        ))}
      </ul>
      {note && <small>{note}</small>}
      {verdict.over && (
        <p role="alert">
          This request is larger than {model} can read
          {localModel(model)
            ? " with the server's Ollama context (OLLAMA_CONTEXT " +
              fmt(context) +
              ")"
            : ""}
          . Choose a smaller scope, fewer references or a model with a larger
          context.
        </p>
      )}
      <small>Estimated as characters ÷ 4. Exact counts vary by model.</small>
    </details>
  );
}
