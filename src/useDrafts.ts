import { useEffect, useRef, useState } from "react";
import { goOnFrom, work, type Draft, type Place, type Plan } from "./drafting";
import { replyText, upToDate } from "./generation";
import type { Studio } from "./store";
import { t } from "./i18n";

/** What one model wrote for the writing assistant. */
export type Suggestion = {
  model: string;
  /** Every version, oldest first. */
  drafts: Draft[];
  shown: number;
  /** The text so far, while the model is writing. */
  writing?: string;
  /** Why the last attempt brought nothing, and how to repeat it. */
  error?: string;
  failed?: Plan;
};

/** Suggestions by one or more models. New ones never replace earlier ones. */
export function useDrafts(s: Studio, notify: (message: string) => void) {
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]),
    [preparing, prepare] = useState(false),
    [error, fail] = useState("");
  const ctl = useRef<AbortController | null>(null);
  useEffect(() => () => ctl.current?.abort(), []);
  const busy = preparing || suggestions.some((x) => x.writing !== undefined);

  function change(model: string, next: (old: Suggestion) => Suggestion | null) {
    setSuggestions((list) =>
      list.flatMap((x) => (x.model === model ? (next(x) ?? []) : x)),
    );
  }
  async function write(
    model: string,
    plan: Plan,
    { signal }: AbortController,
    from?: Place & { begun?: string },
    /** The draft this goes on with. Others are added at the end. */
    at?: number,
  ) {
    const writing = (text: string) =>
      change(model, (x) => ({
        ...x,
        writing: text,
        error: undefined,
        failed: undefined,
      }));
    writing("");
    try {
      const made = await work({
        plan,
        from,
        model,
        aborted: () => signal.aborted,
        send: (writer, prompt, progress) =>
          upToDate(s, signal, (rev) =>
            replyText(
              { ...plan.material, rev, model: writer, prompt },
              signal,
              progress,
            ),
          ),
        progress: writing,
        notify,
      });
      change(model, (x) => {
        const place = at ?? x.drafts.length;
        return {
          ...x,
          writing: undefined,
          drafts: x.drafts.toSpliced(place, at === undefined ? 0 : 1, ...made),
          shown: place + made.length - 1,
        };
      });
    } catch (e: any) {
      change(model, (x) => ({
        ...x,
        writing: undefined,
        error: signal.aborted ? t("Stopped") : t(e),
        failed: plan,
      }));
    }
  }
  /** Asks every model, after the material for the request is ready. */
  async function generate(
    models: string[],
    build: (signal: AbortSignal) => Promise<Plan>,
  ) {
    const control = (ctl.current = new AbortController());
    prepare(true);
    fail("");
    try {
      const plan = await build(control.signal);
      control.signal.throwIfAborted();
      setSuggestions((old) => [
        ...models.map(
          (model) =>
            old.find((x) => x.model === model) ?? {
              model,
              drafts: [],
              shown: 0,
              writing: "",
            },
        ),
        // What another model wrote before is still there to use.
        ...old.filter((x) => x.drafts.length && !models.includes(x.model)),
      ]);
      await Promise.all(models.map((m) => write(m, plan, control)));
    } catch (e: any) {
      fail(control.signal.aborted ? t("Stopped") : t(e));
    } finally {
      prepare(false);
    }
  }
  /** Repeats a request as it was, or asks for the rest of a draft. */
  function again({ model, drafts, shown, failed }: Suggestion, rest: boolean) {
    const draft = drafts[shown] as Draft | undefined;
    if (busy) return;
    const control = (ctl.current = new AbortController());
    if (failed && !rest) return write(model, failed, control);
    if (!draft) return;
    const { plan, step, previous, waiting } = draft;
    return rest
      ? write(model, plan, control, goOnFrom(draft), shown)
      : write(model, plan, control, {
          step,
          previous: waiting ? draft.text : previous,
        });
  }
  return {
    suggestions,
    change,
    busy,
    error,
    fail,
    generate,
    again,
    stop: () => ctl.current?.abort(),
  };
}
