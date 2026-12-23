import "./insights.css";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { outline } from "../shared/model";
import { audit, open, passages, type Results } from "./audit";
import { cloud, modelList, replyText, upToDate } from "./generation";
import { useKept } from "./kept";
import type { Studio } from "./store";
import { ask } from "./ui";
import { t } from "./i18n";

/** Reads the manuscript for plot holes, a passage at a time. */
export function PlotCheck({ s }: { s: Studio }) {
  // The findings stay while other pages are open.
  const [results, record, latest] = useKept<Results>("audit:" + s.epoch, {}),
    [auto, enable] = useState(localStorage.getItem("auto-audit") === "true"),
    [status, report] = useState(""),
    [writing, write] = useState(""),
    [problem, fail] = useState("");
  const running = !!status;
  const ctl = useRef<AbortController | null>(null);
  // An automatic check that failed waits for the next edit.
  const failed = useRef<unknown>(null);
  const viewer = s.user.role === "viewer";
  const parts = useMemo(() => passages(s.rows), [s.rows]),
    checked = parts.filter((p) => results[p.key]),
    left = parts.filter((p) => open(p, results)).length;

  async function scan(manual = false, all = false) {
    if (ctl.current) return;
    const { signal } = (ctl.current = new AbortController());
    const { acts } = s.p;
    fail("");
    report(t("Checking chapter continuity…"));
    try {
      const { names } = await modelList();
      const model = manual
        ? names.find((m) => m === localStorage.getItem("model")) || names[0]
        : names.find((m) => !cloud(m));
      signal.throwIfAborted();
      if (!model)
        throw Error(
          manual
            ? window.orchard
              ? "Connect Codex or Claude in Settings → AI."
              : "Open the Desktop Bridge for Codex or Claude."
            : "Automatic checks require a local model. Use Check chapters now for subscriptions.",
        );
      if (
        cloud(model) &&
        !(await ask({
          title: t("Send the manuscript to {model}?", { model }),
          body: t(
            "The manuscript is sent in sections with relevant Codex context for a plot review.",
          ),
          confirm: t("Send for review"),
        }))
      )
        return;
      signal.throwIfAborted();
      if (all) record({});
      await audit({
        read: () => passages(outline(s.latest.current)),
        results: latest,
        record,
        progress(part, at, of) {
          write("");
          report(
            t("Checking passage {at} of {total} · {name}", {
              at,
              total: of,
              name: t(part.label),
            }),
          );
        },
        send: (part, prompt) =>
          upToDate(s, signal, (rev) =>
            replyText(
              {
                rev,
                scene: part.scene,
                model,
                chat: "",
                prompt,
                scope: "None",
                auto: true,
                extra: [],
                future: false,
              },
              signal,
              write,
            ),
          ),
      });
    } catch (e: any) {
      if (!signal.aborted) {
        failed.current = acts;
        fail(t(e));
      }
    } finally {
      ctl.current = null;
      report("");
      write("");
    }
  }
  useEffect(() => () => ctl.current?.abort(), []);
  const review = useEffectEvent(() => {
    if (left && failed.current !== s.p.acts) void scan();
  });
  useEffect(() => {
    if (!auto || viewer || running) return;
    const timer = setTimeout(() => review(), 2000);
    return () => clearTimeout(timer);
  }, [auto, viewer, running, s.p.acts]);

  return (
    <>
      <h2>{t("Plot holes")}</h2>
      {viewer ? (
        <small>
          {t(
            "Your account can only read this project, so it can’t check the plot.",
          )}
        </small>
      ) : (
        <>
          <label>
            <input
              type="checkbox"
              checked={auto}
              onChange={(e) => {
                enable(e.target.checked);
                failed.current = null;
                localStorage.setItem("auto-audit", String(e.target.checked));
              }}
            />
            {t("Automatically check chapters in Review with local Ollama")}
          </label>
          <small>
            {t(
              "Scans all scene text in sections using a condensed record of earlier facts. Check findings against the manuscript.",
            )}
          </small>
          <div className="flow">
            {running ? (
              <button
                onClick={() => {
                  // Nor does a stopped one start again by itself.
                  failed.current = s.p.acts;
                  ctl.current?.abort();
                }}
              >
                {t("Stop")}
              </button>
            ) : (
              <>
                {(!!left || !checked.length) && (
                  <button disabled={!parts.length} onClick={() => scan(true)}>
                    {checked.length
                      ? t("Continue checking ({n} left)", { n: left })
                      : t("Check chapters now")}
                  </button>
                )}
                {!!checked.length && (
                  <>
                    <button onClick={() => scan(true, true)}>
                      {t("Check all again")}
                    </button>
                    <button
                      onClick={() => {
                        record({});
                        fail("");
                      }}
                    >
                      {t("Clear")}
                    </button>
                  </>
                )}
              </>
            )}
          </div>
        </>
      )}
      <small role="status">
        {status ||
          (!parts.length && !viewer
            ? t("Add script text to check the plot.")
            : checked.length && !left
              ? t("Every passage is checked.")
              : "")}
      </small>
      {problem && <p role="alert">{problem}</p>}
      {writing && <p className="preserve">{writing}</p>}
      {!!checked.length && (
        <section className="audit" aria-label={t("Plot check findings")}>
          {checked.map((p) => {
            const { text, answer, stopped, full } = results[p.key];
            return (
              <div key={p.key}>
                <button className="quiet" onClick={() => s.go(p.scene)}>
                  {t(p.label)}
                </button>
                {text !== p.text && (
                  <small>
                    {t("This passage has changed since it was checked.")}
                  </small>
                )}
                <p>{answer}</p>
                {stopped && (
                  <small>
                    {full ? t(stopped) : t("This answer ended early.")}
                  </small>
                )}
              </div>
            );
          })}
        </section>
      )}
    </>
  );
}
