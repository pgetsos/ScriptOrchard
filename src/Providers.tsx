import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { Cpu, Feather, RefreshCw, Sparkles } from "lucide-react";
import { api } from "./store";
import { channel, notify } from "./ui";
import { clock, exactly, soon } from "./dates";
import { plural, t } from "./i18n";

type Limit = { used: number; minutes?: number; reset?: number };
type Pairing = { message: string; canPair?: boolean };
type Allowance = { used: number; limit: number; paused: boolean };
type Info = {
  bridge?: boolean;
  failed?: boolean;
  remote?: boolean;
  relay?: string;
  lastSeen?: number;
  address?: string;
  version?: string;
  serverVersion?: string;
  pairing?: Pairing;
  allowance?: Allowance;
  local?: string[];
  chatgpt?: boolean;
  anthropic?: boolean;
  codexStatus?: string;
  codexNote?: string;
  claudeStatus?: string;
  codexPlan?: string;
  claudePlan?: string;
  limits?: Limit[];
  usage?: Record<string, number>;
};
type Provider = "codex" | "claude";

// i18n
const relayHelp: Record<string, string> = {
  disabled:
    "Website pairing is off. Enable DESKTOP_COMPUTE=1 on the server and restart it.",
  waiting:
    "Waiting for Desktop Bridge. On your computer, open the tray workspace over SSH and pair subscriptions in Connect AI.",
  offline:
    "Desktop Bridge stopped checking in. Wake the computer and check the SSH connection in the tray.",
  "local-only":
    "Local compute is connected. Pair subscriptions in the bridge workspace to share ChatGPT and Claude.",
  checking: "The bridge is checking provider logins. Recheck in a few seconds.",
};

// Settings, Assistant and the composer show the same connections. Sharing the
// last answer keeps them in step and avoids an empty panel on every visit.
const store = channel<{
  info?: Info;
  busy: boolean;
  pairing?: boolean;
  signingIn?: Provider;
  error?: string;
}>({ busy: false });
const patch = (next: Partial<ReturnType<typeof store.get>>) =>
  store.set({ ...store.get(), ...next });
let latest = 0;
export async function refreshProviders() {
  const request = ++latest;
  patch({ busy: true, error: undefined });
  const info = await api<Info>("providers").catch(() => ({ failed: true }));
  if (request === latest) patch({ info, busy: false });
}
async function pair() {
  patch({ pairing: true, error: undefined });
  try {
    const pairing = await api<Pairing>("pair-subscriptions", "POST", {});
    patch({ info: { ...store.get().info, pairing } });
  } catch (e) {
    patch({ error: e instanceof Error ? t(e) : t("Pairing failed.") });
  } finally {
    patch({ pairing: false });
  }
}
async function pausePrompts(paused: boolean) {
  patch({ error: undefined });
  try {
    const allowance = await api<Allowance>("bridge-pause", "POST", { paused });
    patch({ info: { ...store.get().info, allowance } });
  } catch (e) {
    patch({
      error: e instanceof Error ? t(e) : t("Could not change this."),
    });
  }
}
let attempt: AbortController | undefined;
async function signIn(provider: Provider, name: string) {
  const ctl = (attempt = new AbortController());
  patch({ signingIn: provider, error: undefined });
  try {
    await api("providers/sign-in", "POST", { provider }, ctl.signal);
    notify(t("{name} is connected. Choose a model in Assistant.", { name }));
  } catch (e: any) {
    if (!ctl.signal.aborted) patch({ error: t(e) });
  } finally {
    if (attempt === ctl) patch({ signingIn: undefined });
  }
  if (!ctl.signal.aborted) void refreshProviders();
}

const windowName = (minutes?: number) =>
  !minutes
    ? t("Usage limit")
    : minutes === 10080
      ? t("Weekly limit")
      : minutes === 1440
        ? t("Daily limit")
        : minutes % 1440 === 0
          ? t("{n}-day limit", { n: minutes / 1440 })
          : t("{n}-hour limit", { n: Math.round(minutes / 60) });
function Limits({ limits }: { limits: Limit[] }) {
  return (
    <div className="provider-limits">
      {limits.map((w, i) => {
        const left = Math.max(0, Math.round(100 - w.used));
        const name = windowName(w.minutes);
        return (
          <div key={i} data-low={left <= 10 || undefined}>
            <span>{name}</span>
            <progress
              max={100}
              value={left}
              aria-label={t("{name} remaining", { name })}
            />
            <small>
              <strong>
                {left ? t("{n}% left", { n: left }) : t("Used up")}
              </strong>
              {w.reset
                ? " · " +
                  t("resets {time}", { time: soon(new Date(w.reset * 1000)) })
                : ""}
            </small>
          </div>
        );
      })}
    </div>
  );
}

function Row({
  icon,
  name,
  detail,
  state,
  tone,
  children,
}: {
  icon: ReactNode;
  name: string;
  detail: string;
  state: ReactNode;
  tone?: "on" | "low" | "wait";
  children?: ReactNode;
}) {
  return (
    <li className="provider" data-tone={tone}>
      <span className="provider-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="provider-name">
        <strong>{name}</strong>
        <small>{detail}</small>
      </span>
      <span className="provider-state">{state}</span>
      {children && <div className="provider-body">{children}</div>}
    </li>
  );
}

const planName = (plan?: string) =>
  plan ? t("{name} plan", { name: plan[0].toUpperCase() + plan.slice(1) }) : "";
function Subscription({
  provider,
  info,
  signingIn,
  compact,
}: {
  provider: Provider;
  info?: Info;
  signingIn?: Provider;
  compact: boolean;
}) {
  const codex = provider === "codex";
  const name = codex ? "ChatGPT" : "Claude",
    // not translated: names
    program = codex ? "Codex" : "Claude Code";
  const desktop = !!window.orchard;
  const connected = !!(codex ? info?.chatgpt : info?.anthropic);
  const status =
    (codex ? info?.codexStatus : info?.claudeStatus) ??
    (connected ? "connected" : "sign in required");
  const missing = status === "CLI not found",
    failed = status === "check failed",
    outdated = status === "update needed";
  const waiting = signingIn === provider;

  const limits = codex ? info?.limits || [] : [];
  // Connected, but the plan cannot answer until a limit resets.
  const spent = connected && limits.some((w) => w.used >= 99.5);
  const usage = Object.entries(info?.usage || {}).filter(([model]) =>
    model.startsWith(name),
  );
  let note = "";
  if (info && !connected && !waiting)
    note = missing
      ? codex
        ? desktop
          ? t("Install Codex on this computer, then choose Recheck.")
          : t("Install Codex on the bridge computer, then choose Recheck.")
        : desktop
          ? t(
              "Install Claude Code or the Claude app on this computer, then choose Recheck.",
            )
          : t(
              "Install Claude Code or the Claude app on the bridge computer, then choose Recheck.",
            )
      : failed
        ? t("{name} did not respond. Choose Recheck to try again.", {
            name: program,
          })
        : outdated
          ? info.codexNote
            ? t(info.codexNote)
            : t("Update {name}, then choose Recheck.", { name: program })
          : status === "sign in with ChatGPT"
            ? t(
                "Codex is not using a ChatGPT account. Sign in with ChatGPT to use your plan.",
              )
            : status === "sign in with Claude"
              ? t(
                  "Claude Code is not using a Claude account. Sign in with Claude to use your plan.",
                )
              : desktop
                ? t("Sign in with your {name} account to use your plan.", {
                    name,
                  })
                : t("Sign in to {name} on the bridge computer.", {
                    name: program,
                  });
  else if (connected && !limits.length && !info?.remote)
    note = codex
      ? t("Remaining usage is unavailable. Check it in Codex.")
      : t("Claude Code does not report remaining usage. Check it in Claude.");
  return (
    <Row
      icon={codex ? <Sparkles /> : <Feather />}
      name={name}
      detail={[program, planName(codex ? info?.codexPlan : info?.claudePlan)]
        .filter(Boolean)
        .join(" · ")}
      tone={
        !info || waiting ? "wait" : spent ? "low" : connected ? "on" : undefined
      }
      state={
        !info ? (
          t("Checking…")
        ) : waiting ? (
          <button type="button" onClick={() => attempt?.abort()}>
            {t("Cancel")}
          </button>
        ) : spent ? (
          t("Limit reached")
        ) : connected ? (
          t("Connected")
        ) : missing ? (
          t("Not found")
        ) : failed ? (
          t("No answer")
        ) : outdated ? (
          t("Update needed")
        ) : desktop ? (
          <button
            type="button"
            aria-label={t("Sign in to {name}", { name })}
            disabled={!!signingIn}
            onClick={() => void signIn(provider, name)}
          >
            {t("Sign in")}
          </button>
        ) : (
          t("Signed out")
        )
      }
    >
      {waiting ? (
        <small role="status">{t("Finish signing in from your browser.")}</small>
      ) : limits.length ? (
        <Limits limits={limits} />
      ) : (
        note && !(compact && connected) && <small>{note}</small>
      )}
      {!compact &&
        usage.map(([model, tokens]) => (
          <small key={model}>
            {t("Last reply")} · {model} ·{" "}
            {plural(tokens, { one: "{n} token", other: "{n} tokens" })}
          </small>
        ))}
    </Row>
  );
}

/** How many subscription prompts the bridge sent today, and a way to stop. */
function Prompts({ used, limit, paused }: Allowance) {
  const reached = limit > 0 && used >= limit;
  return (
    <div className="flow" role="group" aria-label={t("Subscription prompts")}>
      <small role="status">
        {limit
          ? t("{used} of {limit} subscription prompts used today.", {
              used,
              limit,
            })
          : plural(used, {
              one: "{n} subscription prompt today. Set dailyPrompts in the bridge settings to limit them.",
              other:
                "{n} subscription prompts today. Set dailyPrompts in the bridge settings to limit them.",
            })}
        {paused
          ? " " + t("Prompts are paused.")
          : reached
            ? " " + t("The limit resets at midnight.")
            : ""}
      </small>
      <button type="button" onClick={() => void pausePrompts(!paused)}>
        {paused ? t("Resume prompts") : t("Pause prompts")}
      </button>
    </div>
  );
}

/** Where assistant models come from, and how much of each plan is left. */
export function ProviderInfo({
  allowPair = false,
  compact = false,
}: {
  allowPair?: boolean;
  compact?: boolean;
}) {
  const { info, pairing, signingIn, error } = useSyncExternalStore(
    store.subscribe,
    store.get,
  );
  useEffect(() => void refreshProviders(), []);
  // Desktop always lists the same rows, so they hold their place while loading.
  if (!info && !window.orchard)
    return <small>{t("Checking connections…")}</small>;
  if (info?.failed)
    return (
      <small role="alert">
        {t("Could not check connections. Check the workspace and retry.")}
      </small>
    );
  if (info && !info.bridge)
    return (
      <small>
        {t(
          relayHelp[info.relay || ""] ||
            "Sign in as owner to check Desktop Bridge subscriptions.",
        )}
        {info.lastSeen &&
          " " + t("Last contact {time}.", { time: exactly(info.lastSeen) })}
      </small>
    );
  const local = info?.local || [];
  return (
    <div className="provider-info" data-compact={compact || undefined}>
      {info && !window.orchard && (
        <small>
          {t("Bridge {version} connected", { version: info.version ?? "" })} ·{" "}
          {info.remote
            ? t("Paired computer via SSH")
            : info.address || t("local workspace")}
          {info.lastSeen &&
            " · " +
              t("Last contact {time}", {
                time: clock(new Date(info.lastSeen), true),
              })}
        </small>
      )}
      {info?.pairing ? (
        <small>{t(info.pairing.message)}</small>
      ) : (
        info &&
        !window.orchard &&
        !info.remote && (
          <small>
            {t(
              "Local workspace only. Use SSH to share subscriptions with the website.",
            )}
          </small>
        )
      )}
      {allowPair && info?.pairing?.canPair && (
        <div className="stack">
          <small>
            {t(
              "Only pair a trusted Docker server. Its owner can send prompts using your ChatGPT and Claude subscriptions while this computer is connected.",
            )}
          </small>
          <button type="button" disabled={pairing} onClick={() => void pair()}>
            {pairing ? t("Pairing…") : t("Pair subscriptions")}
          </button>
        </div>
      )}
      {info?.version && info.serverVersion !== info.version && (
        <small role="status">
          {info.serverVersion
            ? t("Server {version} differs from this bridge.", {
                version: info.serverVersion,
              })
            : t("Server version unknown.")}{" "}
          {t("Check for updates in the bridge menu.")}
        </small>
      )}
      <ul className="providers">
        {(["codex", "claude"] as const).map((provider) => (
          <Subscription
            key={provider}
            {...{ provider, info, signingIn, compact }}
          />
        ))}
        <Row
          icon={<Cpu />}
          name="Ollama"
          detail={t("Models on your own computer")}
          tone={!info ? "wait" : local.length ? "on" : undefined}
          state={
            !info
              ? t("Checking…")
              : local.length
                ? plural(local.length, {
                    one: "{n} model",
                    other: "{n} models",
                  })
                : t("No models")
          }
        >
          {local.length > 0 ? (
            <small>{local.join(", ")}</small>
          ) : (
            info &&
            !compact && (
              <small>
                {info.remote
                  ? t("The paired computer shares no local models.")
                  : t(
                      "Optional. Start Ollama with a writing model, then choose Recheck.",
                    )}
              </small>
            )
          )}
        </Row>
      </ul>
      {info?.allowance && (!compact || info.allowance.paused) && (
        <Prompts {...info.allowance} />
      )}
      {error && <small role="alert">{error}</small>}
    </div>
  );
}

export function RecheckProviders() {
  const { busy } = useSyncExternalStore(store.subscribe, store.get);
  return (
    <button
      type="button"
      className="secondary recheck"
      aria-busy={busy}
      onClick={() => void refreshProviders()}
    >
      <RefreshCw aria-hidden="true" />
      {t("Recheck")}
    </button>
  );
}
