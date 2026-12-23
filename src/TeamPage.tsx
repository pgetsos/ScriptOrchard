import "./team.css";
import { useCallback, useEffect, useState } from "react";

import { ResetPassword } from "./Account";
import { Invitations } from "./Invitations";
import { ReaderLinks } from "./ReaderLinks";
import { api, book, type Studio } from "./store";
import {
  RolePicker,
  roleName,
  roles,
  titleOf,
  type Managed,
} from "./teamParts";
import { ask, Group } from "./ui";
import { plural, t } from "./i18n";

type Member = { name: string; role: string; projects: Managed[] };

/** People, invitations and reader links on one page. */
export function TeamPage({ s }: { s: Studio }) {
  const owner = s.user.role === "owner";
  const [projects, list] = useState<Managed[]>([]);
  // Somebody new can join while this page is open.
  const [joined, count] = useState(0);
  useEffect(() => {
    api<Managed[]>("projects")
      .then((all) =>
        list(all.filter((p) => ["owner", "co-owner"].includes(p.role))),
      )
      .catch(() => {});
  }, []);
  return (
    <section className="stack settings-panel" aria-labelledby="settings-team">
      <h2 id="settings-team">{t("Team")}</h2>
      <p>
        {t(
          "Viewers read. Commenters also see and write comments. Editors write.",
        )}
        {owner && " " + t("Co-owners also run the project with you.")}
      </p>
      <People owner={owner} me={s.user.name} joined={joined} />
      <Invitations
        owner={owner}
        projects={projects}
        changed={useCallback(() => count((n) => n + 1), [])}
      />
      <ReaderLinks s={s} />
      {owner && <CoOwners />}
    </section>
  );
}

function People({
  owner,
  me,
  joined,
}: {
  owner: boolean;
  me: string;
  joined: number;
}) {
  const [members, set] = useState<Member[]>(),
    [error, fail] = useState("");
  useEffect(() => {
    api("accounts")
      .then(set)
      .catch((e) => fail(t(e)));
  }, [joined]);
  async function send(data: object) {
    try {
      set(await api("accounts", "POST", data));
      fail("");
      return true;
    } catch (e: any) {
      fail(t(e));
      return false;
    }
  }
  return (
    <Group
      title={t("People")}
      name="accounts"
      hint={
        owner
          ? t(
              "Everybody with an account on this server, and what they can do in each project.",
            )
          : t("Everybody with an account who has a part in your projects.")
      }
    >
      {error && <p role="alert">{error}</p>}
      {members?.length === 0 && (
        <small>
          {t("Nobody else has an account yet. Invite somebody below.")}
        </small>
      )}
      <ul className="team-list" aria-label={t("People")}>
        {members?.map((member) => (
          <Person
            key={member.name}
            member={member}
            owner={owner}
            me={member.name === me}
            send={send}
          />
        ))}
      </ul>
      {owner && (
        <details>
          <summary>{t("Add an account yourself")}</summary>
          <form
            className="stack"
            onSubmit={async (e) => {
              e.preventDefault();
              const form = e.currentTarget;
              if (await send(Object.fromEntries(new FormData(form))))
                form.reset();
            }}
          >
            <small>
              {t(
                "For somebody you give the password to in person. An invitation lets them choose their own.",
              )}
            </small>
            <label>
              {t("Username")}
              <input name="name" required autoComplete="off" maxLength={32} />
            </label>
            <label>
              {t("Password")}
              <input
                type="password"
                required
                minLength={16}
                maxLength={256}
                name="password"
                autoComplete="new-password"
                placeholder={t("At least 16 characters")}
              />
            </label>
            <label>
              {t("Role in this project")}
              <select name="role">
                {roles.map((role) => (
                  <option key={role} value={role}>
                    {roleName(role)}
                  </option>
                ))}
              </select>
            </label>
            <button>{t("Add account")}</button>
          </form>
        </details>
      )}
    </Group>
  );
}

function Person({
  member: { name, projects },
  owner,
  me,
  send,
}: {
  member: Member;
  owner: boolean;
  me: boolean;
  send: (data: object) => Promise<boolean>;
}) {
  const here = projects.find((p) => p.id === book),
    others = projects.filter((p) => p !== here);
  const role = (project: Managed) =>
    // Co-owners don't decide about each other, or about themselves.
    !owner && (project.role === "co-owner" || me) ? (
      <span>{roleName(project.role)}</span>
    ) : (
      <RolePicker
        label={name + " · " + titleOf(project)}
        owner={owner}
        none={t("No access")}
        value={project.role}
        change={(permission) =>
          void send({ name, permission, project: project.id })
        }
      />
    );
  const elsewhere = others.filter((p) => p.role !== "none").length;
  return (
    <li>
      <div className="team-row">
        <div>
          <strong>{name}</strong>
          {me && <small> {t("(you)")}</small>}
        </div>
        {here && role(here)}
      </div>
      {(others.length > 0 || owner) && (
        <details>
          <summary>
            {others.length
              ? elsewhere
                ? plural(elsewhere, {
                    one: "In {n} other project",
                    other: "In {n} other projects",
                  })
                : t("Other projects")
              : t("Account")}
          </summary>
          {others.map((project) => (
            <div className="team-row" key={project.id}>
              <span dir="auto">{titleOf(project)}</span>
              {role(project)}
            </div>
          ))}
          {owner && (
            <div className="flow">
              <ResetPassword name={name} />
              <button
                className="danger"
                onClick={async () => {
                  if (
                    await ask({
                      title: t("Remove {name}?", { name }),
                      body: t(
                        "The account and all its sessions are removed. Reader links and invitations that this person made stop working. What they wrote stays. This can’t be undone.",
                      ),
                      confirm: t("Remove account"),
                      danger: true,
                    })
                  )
                    await send({ name, remove: true });
                }}
              >
                {t("Remove account")}
              </button>
            </div>
          )}
        </details>
      )}
    </li>
  );
}

function CoOwners() {
  const [on, set] = useState<boolean>(),
    [error, fail] = useState("");
  useEffect(() => {
    api<{ people: boolean }>("co-owners")
      .then(({ people }) => set(people))
      .catch((e) => fail(t(e)));
  }, []);
  return (
    <Group
      title={t("Co-owners")}
      name="co-owners"
      hint={t(
        "A co-owner can rename and delete the projects they run, tidy files and read the log. Accounts, backups and server settings stay yours.",
      )}
    >
      <label>
        <input
          type="checkbox"
          checked={on ?? false}
          disabled={on === undefined}
          onChange={async (e) => {
            const people = e.target.checked;
            set(people);
            fail("");
            try {
              await api("co-owners", "PUT", { people });
            } catch (e: any) {
              set(!people);
              fail(t(e));
            }
          }}
        />
        {t("Co-owners can manage people in their projects")}
      </label>
      <small>
        {t(
          "They can then change roles, invite people and make reader links there. Only you choose who is a co-owner. Links they made stay open after you turn this off, until you end them.",
        )}
      </small>
      {error && <p role="alert">{error}</p>}
    </Group>
  );
}
