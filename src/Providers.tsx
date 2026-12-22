import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { Cpu, Feather, RefreshCw, Sparkles } from "lucide-react";
import { api } from "./store";
import { channel, notify } from "./ui";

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
    patch({ error: e instanceof Error ? e.message : "Pairing failed." });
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
    patch({ error: e instanceof Error ? e.message : "Could not change this." });
  }
}
let attempt: AbortController | undefined;
async function signIn(provider: Provider, name: string) {
  const ctl = (attempt = new AbortController());
  patch({ signingIn: provider, error: undefined });
  try {
    await api("providers/sign-in", "POST", { provider }, ctl.signal);
    notify(name + " is connected. Choose a model in Assistant.");
  } catch (e: any) {
    if (!ctl.signal.aborted) patch({ error: e.message });
  } finally {
    if (attempt === ctl) patch({ signingIn: undefined });
  }
  if (!ctl.signal.aborted) void refreshProviders();
}

const windowName = (minutes?: number) =>
  !minutes
    ? "Usage limit"
    : minutes === 10080
      ? "Weekly limit"
      : minutes === 1440
        ? "Daily limit"
        : minutes % 1440 === 0
          ? minutes / 1440 + "-day limit"
          : Math.round(minutes / 60) + "-hour limit";
function resetTime(seconds?: number) {
  if (!seconds) return "";
  const at = new Date(seconds * 1000),
    now = new Date();
  const time = at.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
  if (at.toDateString() === now.toDateString()) return "resets " + time;
  const days = (at.getTime() - now.getTime()) / 86400000;
  return (
    "resets " +
    at.toLocaleDateString(
      undefined,
      days < 6 ? { weekday: "long" } : { day: "numeric", month: "short" },
    ) +
    ", " +
    time
  );
}
function Limits({ limits }: { limits: Limit[] }) {
  return (
    <div className="provider-limits">
      {limits.map((w, i) => {
        const left = Math.max(0, Math.round(100 - w.used));
        const name = windowName(w.minutes);
        return (
          <div key={i} data-low={left <= 10 || undefined}>
            <span>{name}</span>
            <progress max={100} value={left} aria-label={name + " remaining"} />
            <small>
              <strong>{left ? left + "% left" : "Used up"}</strong>
              {w.reset ? " · " + resetTime(w.reset) : ""}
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
  plan ? plan[0].toUpperCase() + plan.slice(1) + " plan" : "";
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
  const place = desktop ? "this computer" : "the bridge computer";
  const limits = codex ? info?.limits || [] : [];
  // Connected, but the plan cannot answer until a limit resets.
  const spent = connected && limits.some((w) => w.used >= 99.5);
  const usage = Object.entries(info?.usage || {}).filter(([model]) =>
    model.startsWith(name),
  );
  let note = "";
  if (info && !connected && !waiting)
    note = missing
      ? "Install " +
        (codex ? "Codex" : "Claude Code or the Claude app") +
        " on " +
        place +
        ", then choose Recheck."
      : failed
        ? program + " did not respond. Choose Recheck to try again."
        : outdated
          ? info.codexNote || "Update " + program + ", then choose Recheck."
          : status === "sign in with ChatGPT"
            ? "Codex is not using a ChatGPT account. Sign in with ChatGPT to use your plan."
            : status === "sign in with Claude"
              ? "Claude Code is not using a Claude account. Sign in with Claude to use your plan."
              : desktop
                ? "Sign in with your " + name + " account to use your plan."
                : "Sign in to " + program + " on " + place + ".";
  else if (connected && !limits.length && !info?.remote)
    note = codex
      ? "Remaining usage is unavailable. Check it in Codex."
      : "Claude Code does not report remaining usage. Check it in Claude.";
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
          "Checking…"
        ) : waiting ? (
          <button type="button" onClick={() => attempt?.abort()}>
            Cancel
          </button>
        ) : spent ? (
          "Limit reached"
        ) : connected ? (
          "Connected"
        ) : missing ? (
          "Not found"
        ) : failed ? (
          "No answer"
        ) : outdated ? (
          "Update needed"
        ) : desktop ? (
          <button
            type="button"
            aria-label={"Sign in to " + name}
            disabled={!!signingIn}
            onClick={() => void signIn(provider, name)}
          >
            Sign in
          </button>
        ) : (
          "Signed out"
        )
      }
    >
      {waiting ? (
        <small role="status">Finish signing in from your browser.</small>
      ) : limits.length ? (
        <Limits limits={limits} />
      ) : (
        note && !(compact && connected) && <small>{note}</small>
      )}
      {!compact &&
        usage.map(([model, tokens]) => (
          <small key={model}>
            Last reply · {model} · {tokens.toLocaleString()} tokens
          </small>
        ))}
    </Row>
  );
}

/** How many subscription prompts the bridge sent today, and a way to stop. */
function Prompts({ used, limit, paused }: Allowance) {
  const reached = limit > 0 && used >= limit;
  return (
    <div className="flow" role="group" aria-label="Subscription prompts">
      <small role="status">
        {limit
          ? used + " of " + limit + " subscription prompts used today."
          : used +
            (used === 1 ? " subscription prompt" : " subscription prompts") +
            " today. Set dailyPrompts in the bridge settings to limit them."}
        {paused
          ? " Prompts are paused."
          : reached
            ? " The limit resets at midnight."
            : ""}
      </small>
      <button type="button" onClick={() => void pausePrompts(!paused)}>
        {paused ? "Resume prompts" : "Pause prompts"}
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
  if (!info && !window.orchard) return <small>Checking connections…</small>;
  if (info?.failed)
    return (
      <small role="alert">
        Could not check connections. Check the workspace and retry.
      </small>
    );
  if (info && !info.bridge)
    return (
      <small>
        {relayHelp[info.relay || ""] ||
          "Sign in as owner to check Desktop Bridge subscriptions."}
        {info.lastSeen && (
          <> Last contact {new Date(info.lastSeen).toLocaleString()}.</>
        )}
      </small>
    );
  const local = info?.local || [];
  return (
    <div className="provider-info" data-compact={compact || undefined}>
      {info && !window.orchard && (
        <small>
          Bridge {info.version} connected ·{" "}
          {info.remote
            ? "Paired computer via SSH"
            : info.address || "local workspace"}
          {info.lastSeen && (
            <> · Last contact {new Date(info.lastSeen).toLocaleTimeString()}</>
          )}
        </small>
      )}
      {info?.pairing ? (
        <small>{info.pairing.message}</small>
      ) : (
        info &&
        !window.orchard &&
        !info.remote && (
          <small>
            Local workspace only. Use SSH to share subscriptions with the
            website.
          </small>
        )
      )}
      {allowPair && info?.pairing?.canPair && (
        <div className="stack">
          <small>
            Only pair a trusted Docker server. Its owner can send prompts using
            your ChatGPT and Claude subscriptions while this computer is
            connected.
          </small>
          <button type="button" disabled={pairing} onClick={() => void pair()}>
            {pairing ? "Pairing…" : "Pair subscriptions"}
          </button>
        </div>
      )}
      {info?.version && info.serverVersion !== info.version && (
        <small role="status">
          {info.serverVersion
            ? "Server " + info.serverVersion + " differs from this bridge."
            : "Server version unknown."}{" "}
          Check for updates in the bridge menu.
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
          detail="Models on your own computer"
          tone={!info ? "wait" : local.length ? "on" : undefined}
          state={
            !info
              ? "Checking…"
              : local.length
                ? local.length + (local.length === 1 ? " model" : " models")
                : "No models"
          }
        >
          {local.length > 0 ? (
            <small>{local.join(", ")}</small>
          ) : (
            info &&
            !compact && (
              <small>
                {info.remote
                  ? "The paired computer shares no local models."
                  : "Optional. Start Ollama with a writing model, then choose Recheck."}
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
      Recheck
    </button>
  );
}
