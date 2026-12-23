import {
  Component,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { X } from "lucide-react";
import { version } from "../package.json";
import { copyText } from "./copyText";
import { onEscape } from "./ui";
import { t } from "./i18n";

type Kind = "page" | "panel" | "dialog" | "hidden";
type Problem = { title: string; error: unknown; where: string };

const missing = (error: unknown) =>
  /dynamically imported module|module script failed|Unable to preload/i.test(
    String(error),
  );
/** What a bug report needs. It names the parts that failed, not the writing. */
const details = ({ title, error, where }: Problem) =>
  [
    "Script Orchard " + version,
    title,
    navigator.userAgent,
    location.hash.split("/").slice(0, 2).join("/"),
    error instanceof Error ? error.stack || String(error) : String(error),
    where.trim(),
  ]
    .filter(Boolean)
    .join("\n\n");

function Apology({
  problem,
  kind,
  className,
  again,
  close,
}: {
  problem: Problem;
  kind: Kind;
  className?: string;
  again: () => void;
  close?: () => void;
}) {
  const [status, say] = useState(""),
    [refused, refuse] = useState(false);
  const text = details(problem),
    lost = missing(problem.error);
  // Browsers don't ask again for a file that failed, until the page reloads.
  async function reload() {
    say(t("Checking the connection…"));
    const there = await fetch("/", { cache: "no-store" }).then(
      (r) => r.ok,
      () => false,
    );
    if (there) location.reload();
    else say(t("The server doesn’t answer yet."));
  }
  const card = (
    <div className="apology" role="alert">
      <h2>{t("{name} stopped working", { name: problem.title })}</h2>
      <p>
        {lost
          ? t(
              "Your writing is safe. This part didn’t arrive from the server. Check your connection, then reload the page.",
            )
          : t(
              "Your writing is safe. The rest of the workspace keeps working and saving.",
            )}
      </p>
      <div className="flow">
        <button className="primary" onClick={lost ? reload : again}>
          {lost ? t("Reload the page") : t("Try again")}
        </button>
        <button
          className="secondary"
          onClick={async () => {
            const copied = await copyText(text);
            refuse(!copied);
            say(
              copied ? t("Copied") : t("Couldn’t copy. Select the text below."),
            );
          }}
        >
          {t("Copy details")}
        </button>
        {close && <button onClick={close}>{t("Close")}</button>}
        <small role="status">{status}</small>
      </div>
      <details open={refused || undefined}>
        <summary>{t("Details")}</summary>
        <pre tabIndex={0} aria-label={t("Error details")}>
          {text}
        </pre>
      </details>
    </div>
  );
  return kind === "dialog" ? (
    <InDialog title={problem.title} close={close ?? again}>
      {card}
    </InDialog>
  ) : kind === "panel" ? (
    <aside className={className} aria-label={problem.title}>
      {card}
    </aside>
  ) : (
    card
  );
}
function InDialog({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onKeyDown={onEscape(close)}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      {children}
    </dialog>
  );
}

/** Appears after a moment, as most parts are here before anyone reads it. */
export function Loading({
  over,
  children = t("Loading…"),
}: {
  /** For a dialog, which has no place of its own on the page yet. */
  over?: boolean;
  children?: ReactNode;
}) {
  return (
    <div role="status" className={"loading-view" + (over ? " over" : "")}>
      {children}
    </div>
  );
}

/**
 * One page or panel. If it fails, the others keep working, and it can be
 * tried again. It also shows that the part is still loading.
 */
export class Part extends Component<
  {
    title: string;
    kind?: Kind;
    /** Of the panel, so that its place stays the same. */
    className?: string;
    /** Another page or project gets another chance. */
    reset?: unknown;
    /** Runs once when the part fails, to save what is left. */
    failed?: () => void;
    close?: () => void;
    children: ReactNode;
  },
  { problem?: { error: unknown }; where: string }
> {
  state: { problem?: { error: unknown }; where: string } = { where: "" };
  static getDerivedStateFromError(error: unknown) {
    return { problem: { error } };
  }
  componentDidCatch(_: unknown, info: { componentStack?: string | null }) {
    this.setState({ where: info.componentStack || "" });
    this.props.failed?.();
  }
  componentDidUpdate(before: { reset?: unknown }) {
    if (this.state.problem && before.reset !== this.props.reset) this.again();
  }
  again = () => {
    this.setState({ problem: undefined, where: "" });
  };
  render() {
    const { title, kind = "page", className, close, children } = this.props,
      { problem, where } = this.state;
    if (!problem)
      return (
        <Suspense
          fallback={
            kind === "hidden" ? null : kind === "panel" ? (
              <aside className={className} aria-label={title}>
                {/* On a phone the panel covers everything else. */}
                {close && (
                  <button
                    className="icon leave-loading"
                    title={t("Close")}
                    aria-label={t("Close {name}", {
                      name: title.toLowerCase(),
                    })}
                    onClick={close}
                  >
                    <X />
                  </button>
                )}
                <Loading />
              </aside>
            ) : (
              <Loading over={kind === "dialog"} />
            )
          }
        >
          {children}
        </Suspense>
      );
    if (kind === "hidden") return null;
    return (
      <Apology
        problem={{ title, error: problem.error, where }}
        kind={kind}
        className={className}
        again={this.again}
        close={close}
      />
    );
  }
}
