import { useEffect, useState } from "react";
import { api, book, type Studio } from "./store";
import { day, NewLink, titleOf, useFirstField, useOpener } from "./teamParts";
import { When } from "./Threads";
import { ask, Group } from "./ui";
import { plural, T, t } from "./i18n";

type ReaderLink = {
  id: string;
  name: string;
  role: "viewer" | "commenter";
  chapters: string[] | null;
  passcode: boolean;
  creator: string;
  expires: number;
  used: number | null;
  state: "open" | "expired" | "revoked";
  /** Who opened it, the last one first. */
  visitors: { name: string; used: number }[];
};

/** Links for people who only read, or read and comment, without an account. */
export function ReaderLinks({ s }: { s: Studio }) {
  const [links, set] = useState<ReaderLink[]>(),
    [form, show] = useState(false),
    [url, reveal] = useState(""),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  const { opener, back } = useOpener();
  useEffect(() => {
    api("links").then(set, (e) => fail(t(e)));
  }, []);
  async function run(work: () => Promise<void>) {
    if (busy) return;
    wait(true);
    fail("");
    try {
      await work();
    } catch (e: any) {
      fail(t(e));
    }
    wait(false);
  }
  const open = links?.filter((x) => x.state === "open"),
    ended = links?.filter((x) => x.state !== "open");
  return (
    <Group
      title={t("Reader links")}
      name="reader-links"
      hint={t(
        "For beta readers without an account. A link opens {title} on a page made for reading, and nothing else.",
        { title: titleOf(s.p) },
      )}
      action={
        !form && (
          <button
            ref={opener}
            onClick={() => {
              show(true);
              reveal("");
            }}
          >
            {t("New reader link")}
          </button>
        )
      }
    >
      {form && (
        <NewReader
          s={s}
          busy={busy}
          cancel={() => {
            show(false);
            back();
          }}
          send={(data) =>
            run(async () => {
              const { token } = await api<{ token: string }>(
                "links",
                "POST",
                data,
              );
              reveal(location.origin + "/read#" + token);
              show(false);
              set(await api("links"));
            })
          }
        />
      )}
      {error && <p role="alert">{error}</p>}
      {url && (
        <NewLink
          url={url}
          about={t("The link is ready. Send it to your reader.")}
          done={() => {
            reveal("");
            back();
          }}
        />
      )}
      {!!open?.length && (
        <ul className="team-list" aria-label={t("Reader links that work")}>
          {open.map((x) => (
            <li key={x.id}>
              <div className="team-row">
                <About link={x} />
                <button
                  className="danger"
                  disabled={busy}
                  onClick={async () => {
                    if (
                      await ask({
                        title: t("End this link?"),
                        body: t(
                          "Whoever is reading with it is shown out at once. Their comments stay.",
                        ),
                        confirm: t("End link"),
                        danger: true,
                      })
                    )
                      await run(async () => {
                        set(await api("links/" + x.id, "DELETE"));
                        back();
                      });
                  }}
                >
                  {t("End link")}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {!!ended?.length && (
        <details>
          <summary>{t("Links that ended")}</summary>
          <ul className="team-list">
            {ended.map((x) => (
              <li key={x.id}>
                <About link={x} />
              </li>
            ))}
          </ul>
        </details>
      )}
      {!window.orchard && (
        <a
          href={"/read?book=" + encodeURIComponent(book)}
          target="_blank"
          rel="noreferrer"
        >
          {t("See the page as readers do")}
        </a>
      )}
    </Group>
  );
}

function About({ link }: { link: ReaderLink }) {
  const names = [...new Set(link.visitors.map((x) => x.name))];
  return (
    <div>
      <strong dir="auto">{link.name || t("Readers give their name")}</strong>
      <small>
        {[
          link.role === "viewer" ? t("Can read") : t("Can read and comment"),
          link.chapters &&
            plural(link.chapters.length, {
              one: "{n} chapter",
              other: "{n} chapters",
            }),
          link.passcode && t("with a passcode"),
        ]
          .filter(Boolean)
          .join(" · ")}
      </small>
      <small>
        {link.used ? (
          <T
            text={
              link.name || !names.length
                ? "Last used <1/>"
                : names.length > 5
                  ? "Last used <1/> by <2>{names}</2> and {n} more"
                  : "Last used <1/> by <2>{names}</2>"
            }
            values={{
              names: names.slice(0, 5).join(", "),
              n: names.length - 5,
            }}
            parts={{
              1: <When at={new Date(link.used).toISOString()} />,
              2: <span dir="auto" />,
            }}
          />
        ) : (
          t("Not opened yet")
        )}
      </small>
      <small>
        {link.state === "open"
          ? t("Works until {day}", { day: day(link.expires) })
          : link.state === "expired"
            ? t("Expired on {day}", { day: day(link.expires) })
            : t("Ended")}
      </small>
    </div>
  );
}

function NewReader({
  s,
  busy,
  send,
  cancel,
}: {
  s: Studio;
  busy: boolean;
  send: (data: object) => void;
  cancel: () => void;
}) {
  const [some, limit] = useState(false),
    [chosen, choose] = useState<ReadonlySet<string>>(new Set());
  const form = useFirstField(),
    chapters = s.p.acts.flatMap((act) => act.chapters);
  return (
    <form
      ref={form}
      className="stack team-form"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const passcode = String(form.get("passcode") ?? "").trim();
        send({
          name: String(form.get("name") ?? ""),
          role: form.get("role"),
          days: Number(form.get("days")),
          ...(passcode ? { passcode } : {}),
          ...(some
            ? {
                chapters: chapters
                  .map((c) => c.id)
                  .filter((c) => chosen.has(c)),
              }
            : {}),
        });
      }}
    >
      <label>
        {t("Name of the reader")}
        <input
          name="name"
          maxLength={40}
          autoComplete="off"
          placeholder={t("Leave empty to ask for a name")}
        />
      </label>
      <label>
        {t("They can")}
        <select name="role" defaultValue="commenter">
          <option value="viewer">{t("Read")}</option>
          <option value="commenter">{t("Read and comment")}</option>
        </select>
        <small>
          {t(
            "People who comment also see all open comments in these chapters, yours included.",
          )}
        </small>
      </label>
      <label>
        {t("The link works for")}
        <select name="days" defaultValue="30">
          <option value="7">{t("7 days")}</option>
          <option value="30">{t("30 days")}</option>
          <option value="90">{t("90 days")}</option>
          <option value="365">{t("1 year")}</option>
        </select>
      </label>
      <label>
        {t("Passcode")}
        <input
          name="passcode"
          minLength={6}
          maxLength={64}
          autoComplete="off"
          placeholder={t("Optional, at least 6 characters")}
        />
        <small>
          {t("Tell it to your reader another way, not in the same message.")}
        </small>
      </label>
      <label>
        <input
          type="checkbox"
          checked={some}
          onChange={(e) => limit(e.target.checked)}
        />
        {t("Only some chapters")}
      </label>
      {some && (
        <fieldset className="team-chapters">
          <legend className="hidden-label">
            {t("Chapters for this link")}
          </legend>
          {chapters.map((c, i) => (
            <label key={c.id}>
              <input
                type="checkbox"
                checked={chosen.has(c.id)}
                onChange={(e) => {
                  const next = new Set(chosen);
                  if (e.target.checked) next.add(c.id);
                  else next.delete(c.id);
                  choose(next);
                }}
              />
              <span dir="auto">
                {i + 1}. {c.title.trim() || t("Untitled chapter")}
              </span>
            </label>
          ))}
        </fieldset>
      )}
      <div className="flow">
        <button className="primary" disabled={busy || (some && !chosen.size)}>
          {t("Create link")}
        </button>
        <button type="button" onClick={cancel}>
          {t("Cancel")}
        </button>
      </div>
    </form>
  );
}
