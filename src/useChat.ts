import { useEffect, useEffectEvent, useRef, useState } from "react";
import { replyText, upToDate } from "./generation";
import { beforeLeaving } from "./leaving";
import { placeAnswer, type Answer, type Asked } from "./replies";
import { today, type Studio } from "./store";
import { t } from "./i18n";

type Request = {
  mode: Asked["kind"] | "manual" | "queue";
  model: string;
  /** The conversation that was open, "" for a new one. */
  thread: string;
  prompt: string;
};
type Run = {
  ctl: AbortController;
  epoch: number;
  model: string;
  asked?: Asked;
  /** What arrived so far. */
  text: string;
  kept?: boolean;
};

/** Requests of the assistant, one at a time, and what becomes of the answer. */
export function useChat(s: Studio) {
  const [request, setRequest] = useState<
      (Request & { started: number }) | null
    >(null),
    [stream, setStream] = useState(""),
    [status, notify] = useState("");
  const run = useRef<Run>(undefined);
  const epoch = useRef(s.epoch);
  epoch.current = s.epoch;

  /** Writes an answer into its conversation, once. */
  function keep(mine: Run, answer: Omit<Answer, "model">) {
    // Another project was loaded into this tab, so the answer has no place.
    if (mine.kept || !mine.asked || mine.epoch !== epoch.current) return false;
    mine.kept = true;
    s.update((copy) =>
      placeAnswer(copy, mine.asked!, { ...answer, model: mine.model }, today()),
    );
    return true;
  }
  async function during(next: Request, work: (mine: Run) => Promise<void>) {
    if (run.current) return;
    const mine: Run = {
      ctl: new AbortController(),
      epoch: s.epoch,
      model: next.model,
      text: "",
    };
    run.current = mine;
    setRequest({ ...next, started: Date.now() });
    setStream("");
    notify("");
    try {
      await work(mine);
    } catch (e: any) {
      if (mine.epoch === epoch.current)
        notify(mine.ctl.signal.aborted ? t("Stopped") : t(e));
    } finally {
      run.current = undefined;
      setRequest(null);
      setStream("");
    }
  }
  /** Asks the model. Returns whether there is an answer, whole or in part. */
  async function answer(mine: Run, asked: Asked, data: object) {
    mine.asked = asked;
    const { signal } = mine.ctl;
    const result = await upToDate(s, signal, (rev) =>
      replyText({ ...data, rev, model: mine.model }, signal, (text) => {
        mine.text = text;
        setStream(text);
      }),
    );
    if (!keep(mine, { content: result.content, stopped: !!result.stopped }))
      return false;
    notify(
      [
        result.stopped && t(result.stopped),
        result.sources?.length &&
          t("Included {names}", { names: result.sources.join(", ") }),
      ]
        .filter(Boolean)
        .join(" "),
    );
    return true;
  }
  const putAway = useEffectEvent(() => {
    const mine = run.current;
    if (!mine) return;
    if (mine.text.trim()) keep(mine, { content: mine.text, stopped: true });
    mine.ctl.abort();
  });
  useEffect(() => {
    const forget = beforeLeaving(() => putAway());
    return () => {
      forget();
      putAway();
    };
  }, []);
  useEffect(() => {
    run.current?.ctl.abort();
    notify("");
  }, [s.epoch]);
  return {
    request,
    stream,
    status,
    notify,
    during,
    answer,
    stop: () => run.current?.ctl.abort(),
  };
}
