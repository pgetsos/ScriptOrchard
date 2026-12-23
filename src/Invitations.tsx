import { useEffect, useState } from "react";
import type { GivenRole } from "../server/access";
import { api, book, writer } from "./store";
import {
  day,
  NewLink,
  RolePicker,
  roleName,
  titleOf,
  useFirstField,
  useOpener,
  type Managed,
} from "./teamParts";
import { ask, Group } from "./ui";
import { t } from "./i18n";

type Invitation = {
  id: string;
  email: string;
  creator: string;
  created: number;
  expires: number;
  used: number | null;
  /** The account that came of it. */
  name: string | null;
  state: "open" | "used" | "expired" | "withdrawn";
  projects: { id: string; title: string; role: GivenRole }[];
};
type Answer = {
  /** Whether this server can send email. */
  email: boolean;
  invitations: Invitation[];
};
type Made = Answer & {
  id: string;
  token: string;
  sent?: boolean;
  problem?: string;
};

export function Invitations({
  owner,
  projects,
  changed,
}: {
  owner: boolean;
  projects: Managed[];
  /** Somebody accepted an invitation since the last look. */
  changed: () => void;
}) {
  const [known, set] = useState<Answer>(),
    [form, show] = useState(false),
    [link, reveal] = useState<{ url: string; about: string }>(),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  const { opener, back } = useOpener();
  useEffect(() => {
    const look = () => api<Answer>("invitations").then(set, (e) => fail(t(e)));
    void look();
    const back = () => document.hidden || void look();
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, []);
  const accepted =
    known?.invitations.filter((x) => x.state === "used").length ?? 0;
  useEffect(() => {
    if (accepted) changed();
  }, [accepted, changed]);
  async function send(path: string, method: string, data?: object) {
    if (busy) return undefined;
    wait(true);
    fail("");
    try {
      const answer = await api<Made>(path, method, data);
      set(answer);
      return answer;
    } catch (e: any) {
      fail(t(e));
      return undefined;
    } finally {
      wait(false);
    }
  }
  function made({ id, token, sent, problem, invitations }: Made) {
    const email = invitations.find((x) => x.id === id)?.email;
    reveal({
      url: location.origin + "/join#" + token,
      about: sent
        ? t(
            "The invitation is on its way to {email}. You can also send the link yourself.",
            { email: email ?? "" },
          )
        : problem
          ? t("{problem} Send the link yourself instead.", {
              problem: t(problem),
            })
          : t("The invitation is ready. Send this link to the person."),
    });
    show(false);
  }
  const open = known?.invitations.filter((x) =>
      ["open", "expired"].includes(x.state),
    ),
    past = known?.invitations.filter((x) =>
      ["used", "withdrawn"].includes(x.state),
    );
  return (
    <Group
      title={t("Invitations")}
      name="invitations"
      hint={t(
        "For people who should have an account. They choose their own name and password. An invitation works once, for 7 days.",
      )}
      action={
        !form && (
          <button
            ref={opener}
            onClick={() => {
              show(true);
              reveal(undefined);
            }}
          >
            {t("Invite somebody")}
          </button>
        )
      }
    >
      {form && known && (
        <Invite
          owner={owner}
          projects={projects}
          email={known.email}
          busy={busy}
          cancel={() => {
            show(false);
            back();
          }}
          send={async (data) => {
            const answer = await send("invitations", "POST", data);
            if (answer) made(answer);
          }}
        />
      )}
      {error && <p role="alert">{error}</p>}
      {link && (
        <NewLink
          {...link}
          done={() => {
            reveal(undefined);
            back();
          }}
        />
      )}
      {!!open?.length && (
        <ul className="team-list" aria-label={t("Open invitations")}>
          {open.map((x) => (
            <li key={x.id}>
              <div className="team-row">
                <div>
                  <strong dir="auto">
                    {x.email || t("Invitation by link")}
                  </strong>
                  <Places projects={x.projects} />
                  <small>
                    {x.state === "expired"
                      ? t("Expired on {day}", { day: day(x.expires) })
                      : t("Waiting, until {day}", { day: day(x.expires) })}
                    {owner &&
                      x.creator !== "owner" &&
                      " · " + t("by {name}", { name: x.creator })}
                  </small>
                </div>
                <div className="flow">
                  <button
                    disabled={busy}
                    title={t("Makes a new link. The one before stops working.")}
                    onClick={async () => {
                      const answer = await send(
                        `invitations/${x.id}/resend`,
                        "POST",
                        {},
                      );
                      if (answer) made(answer);
                    }}
                  >
                    {x.email && known?.email ? t("Send again") : t("New link")}
                  </button>
                  <button
                    className="danger"
                    disabled={busy}
                    onClick={async () => {
                      if (
                        await ask({
                          title: t("Withdraw this invitation?"),
                          body: t("Its link stops working at once."),
                          confirm: t("Withdraw"),
                          danger: true,
                        })
                      )
                        if (await send("invitations/" + x.id, "DELETE")) back();
                    }}
                  >
                    {t("Withdraw")}
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      {!!past?.length && (
        <details>
          <summary>{t("Earlier invitations")}</summary>
          <ul className="team-list">
            {past.map((x) => (
              <li key={x.id}>
                <strong dir="auto">
                  {x.email || x.name || t("Invitation by link")}
                </strong>
                <Places projects={x.projects} />
                <small>
                  {x.used
                    ? t("{name} joined on {day}", {
                        name: x.name ?? "",
                        day: day(x.used),
                      })
                    : t("Withdrawn before anybody used it")}
                </small>
              </li>
            ))}
          </ul>
        </details>
      )}
    </Group>
  );
}
const Places = ({ projects }: { projects: Invitation["projects"] }) =>
  projects.map((p) => (
    <small key={p.id} dir="auto">
      {t("{role} in {project}", {
        role: roleName(p.role),
        project: titleOf(p),
      })}
    </small>
  ));

function Invite({
  owner,
  projects,
  email,
  busy,
  send,
  cancel,
}: {
  owner: boolean;
  projects: Managed[];
  email: boolean;
  busy: boolean;
  send: (data: object) => void;
  cancel: () => void;
}) {
  const [roles, give] = useState<Record<string, string>>({
    [book]: "commenter",
  });
  const [address, write] = useState(""),
    form = useFirstField();
  const chosen = projects.flatMap(({ id }) =>
    roles[id] && roles[id] !== "none" ? [{ id, role: roles[id] }] : [],
  );
  const picker = (project: Managed) => (
    <div className="team-row" key={project.id}>
      <span dir="auto">{titleOf(project)}</span>
      <RolePicker
        label={t("Role in {project}", { project: titleOf(project) })}
        owner={owner}
        none={t("No access")}
        value={roles[project.id] ?? "none"}
        change={(role) => give({ ...roles, [project.id]: role })}
      />
    </div>
  );
  const others = projects.filter((p) => p.id !== book);
  return (
    <form
      ref={form}
      className="stack team-form"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        send({
          email: address,
          sender: String(form.get("sender") ?? ""),
          projects: chosen,
        });
      }}
    >
      {email ? (
        <label>
          {t("Email address")}
          <input
            type="email"
            maxLength={254}
            autoComplete="off"
            placeholder={t("Leave empty to copy a link instead")}
            value={address}
            onChange={(e) => write(e.target.value)}
          />
        </label>
      ) : (
        <small>
          {t("You get a link to send yourself.")}
          {owner &&
            " " +
              t(
                "This server can also send invitations by email once SMTP_URL and MAIL_FROM are set.",
              )}
        </small>
      )}
      {owner && (
        <label>
          {t("Your name in the invitation")}
          <input
            name="sender"
            maxLength={40}
            placeholder={t("The owner of this workspace")}
            // Everybody is called Writer until they choose a name.
            defaultValue={writer() === "Writer" ? "" : writer()}
          />
        </label>
      )}
      {projects.filter((p) => p.id === book).map(picker)}
      {others.length > 0 && (
        <details>
          <summary>{t("Also in other projects")}</summary>
          {others.map(picker)}
        </details>
      )}
      <div className="flow">
        <button className="primary" disabled={busy || !chosen.length}>
          {address.trim() ? t("Send invitation") : t("Create link")}
        </button>
        <button type="button" onClick={cancel}>
          {t("Cancel")}
        </button>
      </div>
    </form>
  );
}
