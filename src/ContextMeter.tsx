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
import { number, plural, t } from "./i18n";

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

/** How much of the manuscript goes along, as it is stored: "Full manuscript" */
export const scopeName = (scope: string) =>
  scope === "None" ? t("None", {}, "scope") : t(scope);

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
}: {
  s: Studio;
  request: RequestShape;
  model: string;
  context: number;
  note?: string;
}) {
  const estimate = useEstimate(s, request);
  const total = estimate.total;
  const verdict = assess(total, model, context);
  const local = localModel(model),
    size = { n: total, limit: verdict.limit };
  const said = !model
    ? plural(total, { one: "~{n} token", other: "~{n} tokens" })
    : local
      ? t("~{n} tokens of {limit} available", size)
      : verdict.known
        ? t("~{n} tokens of {limit}", size)
        : t("~{n} tokens of {limit} (assumed)", size);
  return (
    <details className="context-meter" data-over={verdict.over}>
      <summary>
        {said}
        {verdict.over ? " · " + t("too large for {model}", { model }) : ""}
      </summary>
      <ul aria-label={t("Estimated tokens by source")}>
        {estimate.parts.map((p) => (
          <li key={p.label}>
            {t(p.label)}
            {p.detail && p.detail !== "None" ? " (" + t(p.detail) + ")" : ""} ·
            ~{number(p.tokens)}
          </li>
        ))}
      </ul>
      {note && <small>{note} </small>}
      {verdict.over && (
        <p role="alert">
          {local
            ? t(
                "This request is larger than {model} can read with the server's Ollama context (OLLAMA_CONTEXT {context}). Choose a smaller scope, fewer references or a model with a larger context.",
                { model, context },
              )
            : t(
                "This request is larger than {model} can read. Choose a smaller scope, fewer references or a model with a larger context.",
                { model },
              )}
        </p>
      )}
      <small>
        {t("Estimated as characters ÷ 4. Exact counts vary by model.")}
      </small>
    </details>
  );
}
