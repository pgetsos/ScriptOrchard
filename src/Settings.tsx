import { presets, type Preset } from "../server/presets";
import { useEffect, useState, type ReactNode } from "react";
import { DesktopPreferences } from "./Desktop";
import { versionSuffix } from "../packaging/standalone/policy.json";
import { version } from "../package.json";
import { Sections } from "./Sections";
import { settingsNavigation } from "./settingItems";
import { Install } from "./Mobile";
import { Preferences, Trash } from "./Workspace";
import { Controls } from "./Controls";
import { Account as PasswordAndDevices } from "./Account";
import { LocalCopy, Team } from "./Team";
import { Connections } from "./Dialogs";
import { api, writer, type Studio } from "./store";

// Search can open one item. Collapsible settings are found by their summary.
function reveal(key: string, label?: string) {
  const page = document.querySelector(".settings-page");
  const summary = [...(page?.querySelectorAll("summary") || [])].find(
    (x) => label && x.textContent?.trim().startsWith(label),
  );
  const item =
    summary?.parentElement ||
    page?.querySelector<HTMLElement>('[data-setting="' + key + '"]');
  if (!item) return;
  if (item instanceof HTMLDetailsElement) item.open = true;
  item.scrollIntoView({ block: "start" });
  (
    summary ||
    item.querySelector<HTMLElement>("input,select,button,a,[tabindex]")
  )?.focus({ preventScroll: true });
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
  const { sections, label, items } = settingsNavigation(owner, desktop);
  const chosen = s.view("Settings", "Account");
  const section = sections.includes(chosen) ? chosen : "Account";
  const focus = s.view("Settings:focus", "");
  const focusedLabel = items.find((i) => i.key === focus)?.label;
  const { setView } = s;
  useEffect(() => {
    if (chosen !== section) setView("Settings", section);
  }, [chosen, section, setView]);
  useEffect(() => {
    if (!focus) return;
    setView("Settings:focus", "");
    requestAnimationFrame(() => reveal(focus, focusedLabel));
  }, [focus, setView, focusedLabel]);
  return (
    <div className="game scroll settings-page">
      <Sections
        name="Settings"
        items={sections.map(label)}
        value={label(section)}
        select={(t) =>
          s.setView(
            "Settings",
            sections.find((x) => label(x) === t) || "Account",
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
        </Panel>
      ) : (
        <Panel title="Workspace">
          {desktop ? (
            <DesktopPreferences s={s} backups />
          ) : (
            <>
              <p>
                Accounts, backups and the audit log cover every project on this
                server.
              </p>
              <Team />
            </>
          )}
          <Controls s={s} section="owner" />
        </Panel>
      )}
      <small className="release-info">
        Script Orchard{" "}
        {desktop ? "Desktop " + version + versionSuffix : version}{" "}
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
  return (
    <Panel title="Account">
      <p>
        Signed in as <strong>{s.user.name}</strong> · {s.user.role}
      </p>
      <Item name="name">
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
      </Item>
      <PasswordAndDevices s={s} />
      <Controls s={s} section="factor" />
      <Item name="sign-out">
        <button
          onClick={async () => {
            try {
              await s.save();
              await api("logout", "POST");
              location.reload();
            } catch {}
          }}
        >
          Sign out
        </button>
      </Item>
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
    <Item name="game-tools">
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
      <small>{presets[s.preset]?.description} Only you see this choice.</small>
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
    </Item>
  );
}
function Appearance({ s, install }: { s: Studio; install: boolean }) {
  return (
    <Panel title="Appearance">
      <GamePreference s={s} />
      <Preferences s={s} />
      <label>
        Personal dictionary
        <textarea
          maxLength={12000}
          placeholder="Names and words to skip when proofreading"
          defaultValue={localStorage.getItem("words:" + s.user.name) || ""}
          onChange={(e) =>
            localStorage.setItem("words:" + s.user.name, e.target.value)
          }
        />
      </label>
      <small>
        Separate words with spaces or new lines. Stored on this device for your
        proofreading checks.
      </small>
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
        />{" "}
        Notify me when background AI jobs finish
      </label>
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
      {install && (
        <Item name="install">
          <Install />
        </Item>
      )}
    </Panel>
  );
}

function ProjectSettings({ s, offline }: { s: Studio; offline: boolean }) {
  return (
    <Panel title="Project">
      <p>
        These settings apply to{" "}
        <strong>{s.p.title || "Untitled project"}</strong>. Switch, create or
        delete projects under Projects.
      </p>
      <Item name="project">
        <div className="flow">
          <button onClick={() => s.open("Project")}>
            {s.p.title} · Edit project
          </button>
          <button onClick={() => s.open("Export")}>Import or export</button>
          <button onClick={() => s.open("History")}>Revision history</button>
          <button onClick={() => s.open("Full manuscript")}>
            Read full manuscript
          </button>
        </div>
      </Item>
      <Trash s={s} />
      {offline && <LocalCopy s={s} />}
    </Panel>
  );
}
