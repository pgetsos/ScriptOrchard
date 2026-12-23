import { presets, type Preset } from "../shared/presets";
import {
  lazy,
  Suspense,
  useEffect,
  useId,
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
import { t } from "./i18n";
import {
  chosenLanguage,
  languages,
  ownName,
  rememberLanguage,
} from "./languages";

const Passkeys = lazy(() => import("./Passkeys"));
const Server = lazy(() => import("./Server"));
const Tokens = lazy(() => import("./AccessTokens"));
const TeamPage = lazy(() =>
  import("./TeamPage").then((m) => ({ default: m.TeamPage })),
);

// Search can open one item, see settingItems.ts.
function reveal(key: string) {
  const item = document.querySelector<HTMLElement>(
    '.settings-page [data-setting="' + key + '"]',
  );
  if (!item) return false;
  if (item instanceof HTMLDetailsElement) item.open = true;
  item.scrollIntoView({ block: "start" });
  item
    .querySelector<HTMLElement>("summary,input,select,button,a,[tabindex]")
    ?.focus({ preventScroll: true });
  return true;
}

function Item({ name, children }: { name: string; children: ReactNode }) {
  return <div data-setting={name}>{children}</div>;
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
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
      reveal(focus) || (left && setTimeout(() => find(left - 1), 100));
    requestAnimationFrame(() => find(20));
  }, [focus, setView]);
  return (
    <div className="game scroll settings-page" ref={page}>
      <Sections
        name="Settings"
        items={sections.map(label)}
        value={label(section)}
        select={(name) =>
          leaveDraft(s.entryDirty, () =>
            s.setView(
              "Settings",
              sections.find((x) => label(x) === name) || "Account",
            ),
          )
        }
      />
      {section === "Account" ? (
        desktop ? (
          <Panel title={t("Desktop")}>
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
        <Panel title={t("AI")}>
          <section aria-label={t("Connect AI")} data-setting="connect">
            {owner ? (
              <Connections />
            ) : (
              <p>
                {t(
                  "Only the workspace owner can connect a model or Desktop Bridge. Writing, planning and exports work without one.",
                )}
              </p>
            )}
          </section>
          {!desktop && s.user.role !== "viewer" && <AiAccess owner={owner} />}
          {s.user.role !== "viewer" && <PromptSettings s={s} />}
        </Panel>
      ) : section === "Team" ? (
        <Suspense fallback={<p role="status">{t("Opening your team…")}</p>}>
          <TeamPage s={s} />
        </Suspense>
      ) : section === "Server" ? (
        <Panel title={t("Server")}>
          <Suspense fallback={<small>{t("Loading…")}</small>}>
            <Server s={s} />
          </Suspense>
        </Panel>
      ) : (
        <Panel title={t("Workspace")}>
          {desktop ? (
            <DesktopPreferences s={s} backups />
          ) : (
            <>
              <p>
                {t(
                  "Backups and the audit log cover every project on this server. Writer accounts are under Team.",
                )}
              </p>
              <ServerNotes s={s} />
            </>
          )}
          <Controls s={s} section="owner" />
        </Panel>
      )}
      <small className="release-info">
        Script Orchard{" "}
        {desktop
          ? t("Desktop {version}", { version: desktopVersion })
          : version}{" "}
        <a href="/license.txt" target="_blank" rel="noopener">
          {/* not translated: the name of the license */}
          AGPLv3
        </a>{" "}
        <a href="/api/source" download>
          {t("Source code")}
        </a>
      </small>
    </div>
  );
}

function Account({ s }: { s: Studio }) {
  const [leaving, leave] = useState(false),
    [error, fail] = useState("");
  return (
    <Panel title={t("Account")}>
      <Group
        title={s.user.name}
        hint={t("Signed in as {role}", { role: t(s.user.role) })}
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
                    ? t("Couldn’t sign out.")
                    : t(
                        "Your latest changes couldn’t be saved, so you are still signed in.",
                      )) +
                    " " +
                    t(e),
                );
                leave(false);
              }
            }}
          >
            {leaving ? t("Signing out…") : t("Sign out")}
          </button>
        }
      >
        {error && <p role="alert">{error}</p>}
      </Group>
      <Group title={t("Collaboration")} name="name">
        <label>
          {t("Collaboration display name")}
          <input
            defaultValue={writer()}
            maxLength={30}
            onChange={(e) => localStorage.setItem("writer", e.target.value)}
          />
        </label>
        <small>
          {t(
            "Other writers see this name in shared drafts. The owner assigns access to each project under Team.",
          )}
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
      fail(t("Could not save your preference. Check your connection."));
    } finally {
      wait(false);
    }
  }
  return (
    <Group
      name="game-tools"
      title={t("Writing tools")}
      hint={t(
        "A preset shows the pages you need for the way you write. Only you see this choice.",
      )}
    >
      <label>
        {t("Workspace preset")}
        <select
          disabled={busy}
          aria-label={t("Workspace preset")}
          value={s.defaultPreset}
          onChange={(e) => void change(e.target.value as Preset)}
        >
          {Object.entries(presets).map(([key, item]) => (
            <option key={key} value={key}>
              {t(item.name)}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t("Preset for this project")}
        <select
          aria-label={t("Preset for this project")}
          disabled={busy}
          value={s.projectPreset ?? ""}
          onChange={(e) =>
            void change((e.target.value || null) as Preset | null, true)
          }
        >
          <option value="">{t("Use workspace preset")}</option>
          {Object.entries(presets).map(([k, item]) => (
            <option key={k} value={k}>
              {t(item.name)}
            </option>
          ))}
        </select>
      </label>
      <small>{t(presets[s.preset]?.description)}</small>
      <label>
        <input
          type="checkbox"
          checked={s.gameTools}
          disabled={busy}
          onChange={(e) =>
            void change(e.target.checked ? "all" : "writing", !!s.projectPreset)
          }
        />
        {t("Show game tools")}
      </label>
      <small>
        {t(
          "Show branching dialogue, quests, playtesting and game exports for your account. Hiding them keeps existing project data intact.",
        )}
      </small>
      {error && <p role="alert">{error}</p>}
    </Group>
  );
}
/** The language of menus, buttons and messages, for this account. */
function LanguageChoice({ s }: { s: Studio }) {
  const [busy, wait] = useState(false),
    [error, fail] = useState("");
  async function choose(code: string) {
    wait(true);
    fail("");
    try {
      await saveAndLeave(s);
      await api("language", "PUT", { language: code || null });
      rememberLanguage(code);
      // Texts are looked up once, so everything is drawn again.
      location.reload();
    } catch (e: any) {
      fail(t("Couldn’t change the language.") + " " + t(e));
      wait(false);
    }
  }
  return (
    <Group
      name="interface-language"
      title={t("Language")}
      hint={t(
        "For menus, buttons and messages. What you write keeps its own language, which you choose under Project.",
      )}
    >
      <label>
        {t("Interface language")}
        <select
          value={chosenLanguage()}
          disabled={busy}
          onChange={(e) => void choose(e.target.value)}
        >
          <option value="">{t("Same as browser")}</option>
          {languages.map((code) => (
            <option key={code} value={code} lang={code}>
              {ownName(code)}
            </option>
          ))}
        </select>
      </label>
      {error && <p role="alert">{error}</p>}
    </Group>
  );
}
function Appearance({ s, install }: { s: Studio; install: boolean }) {
  return (
    <Panel title={t("Appearance")}>
      <LanguageChoice s={s} />
      <GamePreference s={s} />
      <Preferences s={s} />
      <Group title={t("Editor")}>
        {s.user.role !== "viewer" && (
          <Item name="autosave">
            <label>
              {t("Autosave interval")}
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
                    {n === 60000
                      ? t("1 minute")
                      : t("{n} seconds", { n: n / 1000 })}
                  </option>
                ))}
              </select>
            </label>
            <small>
              {t(
                "How soon a change is saved. The save button in the top bar saves straight away.",
              )}
            </small>
          </Item>
        )}
        <Item name="text-size">
          <label>
            {t("Text size · {n}px", { n: s.size })}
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
            {t("Highlight Codex references in scenes")}
          </label>
        </Item>
      </Group>
      <ProofSettings s={s} />
      <Group title={t("Notifications")}>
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
          {t("Notify me when background AI jobs finish")}
        </label>
      </Group>
      {install && (
        <Group title={t("App")} name="install">
          <Install />
        </Group>
      )}
    </Panel>
  );
}

function ProjectSettings({ s, offline }: { s: Studio; offline: boolean }) {
  const writes = s.user.role !== "viewer";
  return (
    <Panel title={t("Project")}>
      <Group
        name="project"
        title={s.p.title || t("Untitled project")}
        hint={t("Switch, create or delete projects under Projects.")}
      >
        <div className="flow">
          {writes && (
            <button onClick={() => s.open("Project")}>
              {t("Edit project")}
            </button>
          )}
          <button onClick={() => s.open("Export")}>
            {t("Import or export")}
          </button>
          {writes && (
            <button onClick={() => s.open("History")}>
              {t("Revision history")}
            </button>
          )}
          <button onClick={() => s.open("Full manuscript")}>
            {t("Read full manuscript")}
          </button>
        </div>
      </Group>
      <ManuscriptLanguage s={s} />
      {writes && <Trash s={s} />}
      {offline && <LocalCopy s={s} />}
    </Panel>
  );
}
