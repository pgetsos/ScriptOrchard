import { presets, type Preset } from "../shared/presets";
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { DesktopPreferences } from "./Desktop";
import { desktopVersion } from "../packaging/standalone/policy.json";
import { version } from "../package.json";
import { Sections } from "./Sections";
import { ManuscriptLanguage } from "./ManuscriptLanguage";
import { settingsNavigation } from "./settingItems";
import { Install } from "./Mobile";
import { Preferences } from "./Preferences";
import { Trash } from "./Trash";
import { Controls } from "./Controls";
import { Account as PasswordAndDevices } from "./Account";
import { may } from "./access";
import { AiAccess } from "./AiAccess";
import { ServerNotes } from "./ServerNotes";
import { LocalCopy } from "./Team";
import { Connections } from "./Connections";
import {
  api,
  autosaveChoices,
  autosaveInterval,
  writer,
  type Studio,
} from "./store";
import { saveAndLeave } from "./leaving";
import { PromptSettings } from "./Prompts";
import { ProofSettings } from "./Dictionaries";
import { Group, leaveDraft } from "./ui";

const Passkeys = lazy(() => import("./Passkeys"));
const Server = lazy(() => import("./Server"));
const Tokens = lazy(() => import("./AccessTokens"));
const TeamPage = lazy(() =>
  import("./TeamPage").then((m) => ({ default: m.TeamPage })),
);

// Search can open one item. Collapsible settings are found by their summary.
function reveal(key: string, label?: string) {
  const page = document.querySelector(".settings-page");
  const summary = [...(page?.querySelectorAll("summary") || [])].find(
    (x) => label && x.textContent?.trim().startsWith(label),
  );
  const item =
    summary?.parentElement ||
    page?.querySelector<HTMLElement>('[data-setting="' + key + '"]');
  if (!item) return false;
  if (item instanceof HTMLDetailsElement) item.open = true;
  item.scrollIntoView({ block: "start" });
  (
    summary ||
    item.querySelector<HTMLElement>("input,select,button,a,[tabindex]")
  )?.focus({ preventScroll: true });
  return true;
}

function Item({ name, children }: { name: string; children: ReactNode }) {
  return <div data-setting={name}>{children}</div>;
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  const id = "settings-" + title.toLowerCase().replace(/\W+/g, "-");
  return (
    <section className="stack settings-panel" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {children}
    </section>
  );
}

export function SettingsPage({ s }: { s: Studio }) {
  const desktop = !!window.orchard;
  const owner = s.user.role === "owner";
  const { sections, label, items } = settingsNavigation(owner, desktop, {
    viewer: !may(s, "write"),
    people: may(s, "people"),
  });
  const chosen = s.view("Settings", "Account");
  const section = sections.includes(chosen) ? chosen : "Account";
  const focus = s.view("Settings:focus", "");
  const focusedLabel = items.find((i) => i.key === focus)?.label;
  const { setView } = s;
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => {
    page.current?.scrollTo(0, 0);
  }, [section]);
  useEffect(() => {
    if (chosen !== section) setView("Settings", section);
  }, [chosen, section, setView]);
  useEffect(() => {
    if (!focus) return;
    setView("Settings:focus", "");
    // A section may still be on its way.
    const find = (left: number) =>
      reveal(focus, focusedLabel) ||
      (left && setTimeout(() => find(left - 1), 100));
    requestAnimationFrame(() => find(20));
  }, [focus, setView, focusedLabel]);
  return (
    <div className="game scroll settings-page" ref={page}>
      <Sections
        name="Settings"
        items={sections.map(label)}
        value={label(section)}
        select={(t) =>
          leaveDraft(s.entryDirty, () =>
            s.setView(
              "Settings",
              sections.find((x) => label(x) === t) || "Account",
            ),
          )
        }
      />
      {section === "Account" ? (
        desktop ? (
          <Panel title="Desktop">
            <DesktopPreferences s={s} />
            <Controls s={s} section="factor" />
          </Panel>
        ) : (
          <Account s={s} />
        )
      ) : section === "Appearance" ? (
        <Appearance
          s={s}
          install={items.some((item) => item.key === "install")}
        />
      ) : section === "Project" ? (
        <ProjectSettings
          s={s}
          offline={items.some((item) => item.key === "offline")}
        />
      ) : section === "AI" ? (
        <Panel title="AI">
          <section aria-label="Connect AI" data-setting="connect">
            {owner ? (
              <Connections />
            ) : (
              <p>
                Only the workspace owner can connect a model or Desktop Bridge.
                Writing, planning and exports work without one.
              </p>
            )}
          </section>
          {!desktop && s.user.role !== "viewer" && <AiAccess owner={owner} />}
          {s.user.role !== "viewer" && <PromptSettings s={s} />}
        </Panel>
      ) : section === "Team" ? (
        <Suspense fallback={<p role="status">Opening your team…</p>}>
          <TeamPage s={s} />
        </Suspense>
      ) : section === "Server" ? (
        <Panel title="Server">
          <Suspense fallback={<small>Loading…</small>}>
            <Server s={s} />
          </Suspense>
        </Panel>
      ) : (
        <Panel title="Workspace">
          {desktop ? (
            <DesktopPreferences s={s} backups />
          ) : (
            <>
              <p>
                Backups and the audit log cover every project on this server.
                Writer accounts are under Team.
              </p>
              <ServerNotes s={s} />
            </>
          )}
          <Controls s={s} section="owner" />
        </Panel>
      )}
      <small className="release-info">
        Script Orchard {desktop ? "Desktop " + desktopVersion : version}{" "}
        <a href="/license.txt" target="_blank" rel="noopener">
          AGPLv3
        </a>{" "}
        <a href="/api/source" download>
          Source code
        </a>
      </small>
    </div>
  );
}

function Account({ s }: { s: Studio }) {
  const [leaving, leave] = useState(false),
    [error, fail] = useState("");
  return (
    <Panel title="Account">
      <Group
        title={s.user.name}
        hint={"Signed in as " + s.user.role}
        name="sign-out"
        action={
          <button
            disabled={leaving}
            onClick={async () => {
              leave(true);
              fail("");
              let saved = false;
              try {
                await saveAndLeave(s);
                saved = true;
                await api("logout", "POST");
                location.reload();
              } catch (e: any) {
                fail(
                  (saved
                    ? "Couldn’t sign out. "
                    : "Your latest changes couldn’t be saved, so you are still signed in. ") +
                    e.message,
                );
                leave(false);
              }
            }}
          >
            {leaving ? "Signing out…" : "Sign out"}
          </button>
        }
      >
        {error && <p role="alert">{error}</p>}
      </Group>
      <Group title="Collaboration" name="name">
        <label>
          Collaboration display name
          <input
            defaultValue={writer()}
            maxLength={30}
            onChange={(e) => localStorage.setItem("writer", e.target.value)}
          />
        </label>
        <small>
          Other writers see this name in shared drafts. The owner assigns access
          to each project under Workspace.
        </small>
      </Group>
      <PasswordAndDevices s={s} />
      <Suspense>
        <Passkeys owner={s.user.role === "owner"} />
        <Tokens s={s} />
      </Suspense>
      <Controls s={s} section="factor" />
    </Panel>
  );
}

function GamePreference({ s }: { s: Studio }) {
  const [busy, wait] = useState(false),
    [error, fail] = useState("");
  async function change(choice: Preset | null, project = false) {
    wait(true);
    fail("");
    try {
      await s.changePreset(choice, project);
    } catch {
      fail("Could not save your preference. Check your connection.");
    } finally {
      wait(false);
    }
  }
  return (
    <Group
      name="game-tools"
      title="Writing tools"
      hint="A preset shows the pages you need for the way you write. Only you see this choice."
    >
      <label>
        Workspace preset
        <select
          disabled={busy}
          aria-label="Workspace preset"
          value={s.defaultPreset}
          onChange={(e) => void change(e.target.value as Preset)}
        >
          {Object.entries(presets).map(([key, item]) => (
            <option key={key} value={key}>
              {item.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Preset for this project
        <select
          aria-label="Preset for this project"
          disabled={busy}
          value={s.projectPreset ?? ""}
          onChange={(e) =>
            void change((e.target.value || null) as Preset | null, true)
          }
        >
          <option value="">Use workspace preset</option>
          {Object.entries(presets).map(([k, item]) => (
            <option key={k} value={k}>
              {item.name}
            </option>
          ))}
        </select>
      </label>
      <small>{presets[s.preset]?.description}</small>
      <label>
        <input
          type="checkbox"
          checked={s.gameTools}
          disabled={busy}
          onChange={(e) =>
            void change(e.target.checked ? "all" : "writing", !!s.projectPreset)
          }
        />
        Show game tools
      </label>
      <small>
        Show branching dialogue, quests, playtesting and game exports for your
        account. Hiding them keeps existing project data intact.
      </small>
      {error && <p role="alert">{error}</p>}
    </Group>
  );
}
function Appearance({ s, install }: { s: Studio; install: boolean }) {
  return (
    <Panel title="Appearance">
      <GamePreference s={s} />
      <Preferences s={s} />
      <Group title="Editor">
        {s.user.role !== "viewer" && (
          <Item name="autosave">
            <label>
              Autosave interval
              <select
                defaultValue={
                  autosaveChoices.findLast((n) => n <= autosaveInterval()) ??
                  autosaveChoices[0]
                }
                onChange={(e) =>
                  localStorage.setItem("autosave-ms", e.target.value)
                }
              >
                {autosaveChoices.map((n) => (
                  <option key={n} value={n}>
                    {n === 60000 ? "1 minute" : n / 1000 + " seconds"}
                  </option>
                ))}
              </select>
            </label>
            <small>
              How soon a change is saved. The save button in the top bar saves
              straight away.
            </small>
          </Item>
        )}
        <Item name="text-size">
          <label>
            Text size · {s.size}px
            <input
              type="range"
              min={15}
              max={28}
              value={s.size}
              onChange={(e) => {
                s.resize(+e.target.value);
                localStorage.setItem("size", e.target.value);
              }}
            />
          </label>
        </Item>
        <Item name="links">
          <label>
            <input
              type="checkbox"
              checked={s.links}
              onChange={(e) => {
                s.setLinks(e.target.checked);
                localStorage.setItem("links", String(e.target.checked));
              }}
            />
            Highlight Codex references in scenes
          </label>
        </Item>
      </Group>
      <ProofSettings s={s} />
      <Group title="Notifications">
        <label>
          <input
            type="checkbox"
            defaultChecked={
              localStorage.getItem("notify:" + s.user.name) === "on"
            }
            onChange={async (e) => {
              const input = e.target;
              let enabled = input.checked;
              if (
                enabled &&
                !window.orchard &&
                (!("Notification" in window) ||
                  (await Notification.requestPermission()) !== "granted")
              ) {
                enabled = false;
                input.checked = false;
              }
              localStorage.setItem(
                "notify:" + s.user.name,
                enabled ? "on" : "off",
              );
              window.dispatchEvent(new Event("orchard-notify"));
            }}
          />
          Notify me when background AI jobs finish
        </label>
      </Group>
      {install && (
        <Group title="App" name="install">
          <Install />
        </Group>
      )}
    </Panel>
  );
}

function ProjectSettings({ s, offline }: { s: Studio; offline: boolean }) {
  const writes = s.user.role !== "viewer";
  return (
    <Panel title="Project">
      <Group
        name="project"
        title={s.p.title || "Untitled project"}
        hint="Switch, create or delete projects under Projects."
      >
        <div className="flow">
          {writes && (
            <button onClick={() => s.open("Project")}>Edit project</button>
          )}
          <button onClick={() => s.open("Export")}>Import or export</button>
          {writes && (
            <button onClick={() => s.open("History")}>Revision history</button>
          )}
          <button onClick={() => s.open("Full manuscript")}>
            Read full manuscript
          </button>
        </div>
      </Group>
      <ManuscriptLanguage s={s} />
      {writes && <Trash s={s} />}
      {offline && <LocalCopy s={s} />}
    </Panel>
  );
}
