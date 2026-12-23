import { useEffect, useState } from "react";
import { day, Outcome, ShownOnce, Switch, useTask, type Task } from "./hosting";
import { api, book, type Studio } from "./store";
import { ask } from "./ui";
import { t } from "./i18n";

type Scope = "read" | "write" | "export";
type Token = {
  id: string;
  name: string;
  label: string;
  project: string;
  scopes: Scope[];
  expiry: number;
  used: number | null;
};
type Reply = {
  on: boolean;
  tokens: Token[];
  others?: Token[];
  projects: { id: string; title: string }[];
};
// i18n
const may: Record<Scope, string> = {
  read: "reads",
  write: "changes scenes",
  export: "exports",
};

/** Access tokens for programs that use the API. */
export default function Tokens({ s }: { s: Studio }) {
  const [open, toggle] = useState(false);
  return (
    <details
      data-setting="tokens"
      onToggle={(e) => {
        // Notes about single tokens inside open and close as well.
        if (e.target === e.currentTarget) toggle(e.currentTarget.open);
      }}
    >
      <summary>{t("Access tokens")}</summary>
      {open && <Panel s={s} />}
    </details>
  );
}

function Panel({ s }: { s: Studio }) {
  const [reply, set] = useState<Reply>(),
    [made, show] = useState<{ token: string; label: string }>(),
    [problem, fail] = useState("");
  const task = useTask();
  const load = () => api<Reply>("tokens").then(set);
  useEffect(() => {
    load().catch((e) => fail(t(e)));
  }, []);
  if (!reply)
    return problem ? (
      <p role="alert">{problem}</p>
    ) : (
      <small>{t("Loading…")}</small>
    );
  const { on, tokens, others, projects } = reply;
  return (
    <div className="stack">
      <p>
        {t(
          "A token lets a program work on one project for you, such as a script that counts words. It never does more than you may.",
        )}{" "}
        <a
          href="https://github.com/pgetsos/ScriptOrchard/blob/master/docs/api.md"
          target="_blank"
          rel="noopener noreferrer"
        >
          {t("Read about the API")}
        </a>
      </p>
      {!on && s.user.role !== "owner" && (
        <p>{t("The workspace owner has not turned on access tokens.")}</p>
      )}
      {!on && s.user.role === "owner" && (
        <>
          <p>{t("Access tokens are turned off for this workspace.")}</p>
          <button
            type="button"
            disabled={task.busy}
            onClick={() =>
              void task.run(async () => {
                await api("server/features", "PUT", { tokens: true });
                await load();
                return t("You and your editors can create tokens now.");
              })
            }
          >
            {t("Turn on access tokens")}
          </button>
        </>
      )}
      {!!tokens.length && (
        <List
          label={t("Your tokens")}
          tokens={tokens}
          task={task}
          load={load}
        />
      )}
      {made && (
        <ShownOnce
          title={t("New token")}
          text={t("Copy the token {name} now. It is shown only this once.", {
            name: made.label,
          })}
          value={made.token}
          copy={t("Copy token")}
          hide={t("Hide token")}
          close={() => show(undefined)}
        />
      )}
      <Outcome task={task} />
      {on &&
        (projects.length ? (
          <Create
            projects={projects}
            made={async (next) => {
              show(next);
              await load();
            }}
          />
        ) : (
          <p>{t("You can create tokens for projects you can write in.")}</p>
        ))}
      {!!others?.length && (
        <>
          <h4>{t("Tokens of others")}</h4>
          <List
            label={t("Tokens of others")}
            tokens={others}
            task={task}
            load={load}
            named
          />
        </>
      )}
    </div>
  );
}

function List({
  label,
  tokens,
  task,
  load,
  named,
}: {
  label: string;
  tokens: Token[];
  task: Task;
  load: () => Promise<void>;
  named?: boolean;
}) {
  return (
    <div role="list" aria-label={label} className="devices">
      {tokens.map((x) => (
        <div className="settings-item" role="listitem" key={x.id}>
          <div>
            <strong>{x.label}</strong>
            <small>
              {[
                named ? x.name : "",
                x.project,
                x.scopes.map((scope) => t(may[scope])).join(", "),
                t("ends {day}", { day: day(x.expiry) }),
                x.used
                  ? t("last used {day}", { day: day(x.used) })
                  : t("not used yet"),
              ]
                .filter(Boolean)
                .join(" · ")}
            </small>
          </div>
          <button
            type="button"
            disabled={task.busy}
            aria-label={t("Remove token {name}", { name: x.label })}
            onClick={async () => {
              if (
                await ask({
                  title: t("Remove {name}?", { name: x.label }),
                  body: t(
                    "The program that uses this token stops working at once.",
                  ),
                  confirm: t("Remove token"),
                  danger: true,
                })
              )
                await task.run(async () => {
                  await api("tokens", "DELETE", { id: x.id });
                  await load();
                  return t("Removed {name}.", { name: x.label });
                });
            }}
          >
            {t("Remove")}
          </button>
        </div>
      ))}
    </div>
  );
}

function Create({
  projects,
  made,
}: {
  projects: Reply["projects"];
  made: (token: { token: string; label: string }) => Promise<void>;
}) {
  const [label, setLabel] = useState(""),
    [project, choose] = useState(
      projects.some((x) => x.id === book) ? book : projects[0].id,
    ),
    [scopes, allow] = useState<Scope[]>(["read"]),
    [days, last] = useState("90"),
    [password, setPassword] = useState("");
  const task = useTask();
  const scope = (name: Scope, title: string, note: string) => (
    <Switch
      title={title}
      note={note}
      checked={scopes.includes(name)}
      change={(on) =>
        allow(on ? [...scopes, name] : scopes.filter((x) => x !== name))
      }
    />
  );
  return (
    <form
      className="stack"
      aria-label={t("New access token")}
      onSubmit={(e) => {
        e.preventDefault();
        void task.run(async () => {
          const { token } = await api<{ token: string }>("tokens", "POST", {
            label,
            book: project,
            scopes,
            days: Number(days),
            password,
          });
          setPassword("");
          setLabel("");
          await made({ token, label });
        });
      }}
    >
      <h4>{t("New token")}</h4>
      <label>
        {t("Name of the token")}
        <input
          required
          maxLength={60}
          placeholder={t("Word count widget")}
          value={label}
          onChange={(e) => setLabel(e.target.value)}
        />
      </label>
      <label>
        {t("Project")}
        <select value={project} onChange={(e) => choose(e.target.value)}>
          {projects.map((x) => (
            <option key={x.id} value={x.id}>
              {x.title}
            </option>
          ))}
        </select>
      </label>
      <fieldset className="scopes">
        <legend>{t("What it may do")}</legend>
        {scope("read", t("Read"), t("Scenes, outline, Codex and word counts."))}
        {scope(
          "write",
          t("Change scenes"),
          t("Replaces the text of scenes. Earlier text stays in the history."),
        )}
        {scope("export", t("Export"), t("The whole manuscript as a file."))}
      </fieldset>
      <label>
        {t("Ends after")}
        <select value={days} onChange={(e) => last(e.target.value)}>
          <option value="7">{t("7 days")}</option>
          <option value="30">{t("30 days")}</option>
          <option value="90">{t("90 days")}</option>
          <option value="365">{t("1 year")}</option>
        </select>
      </label>
      <label>
        {t("Your password")}
        <input
          type="password"
          autoComplete="current-password"
          required
          maxLength={256}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      <button disabled={task.busy || !scopes.length}>
        {t("Create token")}
      </button>
      <Outcome task={task} />
    </form>
  );
}
