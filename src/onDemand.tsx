import { use, type ComponentType } from "react";

// Pages and panels that load when they are first shown, so the first screen
// opens sooner. The rest arrives while the browser has nothing else to do.

let ahead = 0;
/** Like lazy(), but it can also load before anyone asks. */
export function onDemand<P extends object>(
  load: () => Promise<ComponentType<P>>,
) {
  let loading: Promise<ComponentType<P>> | undefined,
    asked = false;
  function get() {
    if (loading) return loading;
    const mine = (loading = load());
    // React reads these, so a part that is here already shows at once.
    void mine.then(
      (value) => Object.assign(mine, { status: "fulfilled", value }),
      () => {},
    );
    return mine;
  }
  function OnDemand(props: P) {
    const arriving = get();
    // Someone can ask for a part that is on its way already. A component that
    // still waits has no effects.
    if (!asked) {
      asked = true;
      arriving.catch(reloadForUpdate);
    }
    const Part = use(arriving);
    return <Part {...props} />;
  }
  /** Answers whether it arrived. A failure can wait until someone asks. */
  OnDemand.prefetch = async () => {
    ahead++;
    try {
      await get();
      return true;
    } catch {
      loading = undefined;
      asked = false;
      return false;
    } finally {
      ahead--;
    }
  };
  return OnDemand;
}

/** Loads parts one after another, each while the browser is idle. */
export function whenIdle(parts: { prefetch: () => Promise<boolean> }[]) {
  let stopped = false;
  const idle = () =>
    new Promise<void>((done) =>
      // Safari has no idle callbacks.
      "requestIdleCallback" in window
        ? requestIdleCallback(() => done(), { timeout: 10_000 })
        : setTimeout(done, 1500),
    );
  void (async () => {
    for (const part of parts) {
      await idle();
      // Without a connection the rest would fail as well.
      if (stopped || !navigator.onLine || !(await part.prefetch())) return;
    }
  })();
  return () => {
    stopped = true;
  };
}

// After an upgrade, a tab opened earlier asks for parts of the previous build,
// which no longer exist. Reload once to get the new version. The page asks
// first if anything is unsaved. Without a connection it stays as it is.
// Leaving also breaks off a part that is still loading. Reloading then would
// bring the page back, so first see whether it goes.
let leaving = 0;
let reloading: Promise<void> | undefined;
const reloadForUpdate = () =>
  (reloading ??= reload().finally(() => (reloading = undefined)));
async function reload() {
  if (Date.now() - leaving < 5000)
    await new Promise((resolve) => setTimeout(resolve, 5000));
  const last = Number(sessionStorage.getItem("reloaded-for-update")) || 0;
  if (Date.now() - last < 60_000) return;
  const answer = await fetch("/", { cache: "no-store" }).catch(() => null);
  if (!answer?.ok) return;
  sessionStorage.setItem("reloaded-for-update", String(Date.now()));
  location.reload();
}
if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", () => {
    leaving = Date.now();
  });
  window.addEventListener("vite:preloadError", () => {
    if (!ahead) void reloadForUpdate();
  });
}
