import { useEffect, useState } from "react";
import { day, Outcome, ShownOnce, Switch, useTask, type Task } from "./hosting";
import { api, book, type Studio } from "./store";
import { ask } from "./ui";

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
      <summary>Access tokens</summary>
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
    load().catch((e) => fail(e.message));
  }, []);
  if (!reply)
    return problem ? <p role="alert">{problem}</p> : <small>Loading…</small>;
  const { on, tokens, others, projects } = reply;
  return (
    <div className="stack">
      <p>
        A token lets a program work on one project for you, such as a script
        that counts words. It never does more than you may.{" "}
        <a
          href="https://github.com/pgetsos/ScriptOrchard/blob/master/docs/api.md"
          target="_blank"
          rel="noopener noreferrer"
        >
          Read about the API
        </a>
      </p>
      {!on && s.user.role !== "owner" && (
        <p>The workspace owner has not turned on access tokens.</p>
      )}
      {!on && s.user.role === "owner" && (
        <>
          <p>Access tokens are turned off for this workspace.</p>
          <button
            type="button"
            disabled={task.busy}
            onClick={() =>
              void task.run(async () => {
                await api("server/features", "PUT", { tokens: true });
                await load();
                return "You and your editors can create tokens now.";
              })
            }
          >
            Turn on access tokens
          </button>
        </>
      )}
      {!!tokens.length && (
        <List label="Your tokens" tokens={tokens} task={task} load={load} />
      )}
      {made && (
        <ShownOnce
          title="New token"
          text={`Copy the token ${made.label} now. It is shown only this once.`}
          value={made.token}
          copy="Copy token"
          hide="Hide token"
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
          <p>You can create tokens for projects you can write in.</p>
        ))}
      {!!others?.length && (
        <>
          <h4>Tokens of others</h4>
          <List
            label="Tokens of others"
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
                x.scopes.map((scope) => may[scope]).join(", "),
                "ends " + day(x.expiry),
                x.used ? "last used " + day(x.used) : "not used yet",
              ]
                .filter(Boolean)
                .join(" · ")}
            </small>
          </div>
          <button
            type="button"
            disabled={task.busy}
            aria-label={"Remove token " + x.label}
            onClick={async () => {
              if (
                await ask({
                  title: `Remove ${x.label}?`,
                  body: "The program that uses this token stops working at once.",
                  confirm: "Remove token",
                  danger: true,
                })
              )
                await task.run(async () => {
                  await api("tokens", "DELETE", { id: x.id });
                  await load();
                  return `Removed ${x.label}.`;
                });
            }}
          >
            Remove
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
      aria-label="New access token"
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
      <h4>New token</h4>
      <label>
        Name of the token
        <input
          required
          maxLength={60}
          placeholder="Word count widget"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
        />
      </label>
      <label>
        Project
        <select value={project} onChange={(e) => choose(e.target.value)}>
          {projects.map((x) => (
            <option key={x.id} value={x.id}>
              {x.title}
            </option>
          ))}
        </select>
      </label>
      <fieldset className="scopes">
        <legend>What it may do</legend>
        {scope("read", "Read", "Scenes, outline, Codex and word counts.")}
        {scope(
          "write",
          "Change scenes",
          "Replaces the text of scenes. Earlier text stays in the history.",
        )}
        {scope("export", "Export", "The whole manuscript as a file.")}
      </fieldset>
      <label>
        Ends after
        <select value={days} onChange={(e) => last(e.target.value)}>
          <option value="7">7 days</option>
          <option value="30">30 days</option>
          <option value="90">90 days</option>
          <option value="365">1 year</option>
        </select>
      </label>
      <label>
        Your password
        <input
          type="password"
          autoComplete="current-password"
          required
          maxLength={256}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      <button disabled={task.busy || !scopes.length}>Create token</button>
      <Outcome task={task} />
    </form>
  );
}
