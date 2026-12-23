import { useEffect, useState } from "react";
import { api, book, type Studio } from "./store";
import { day, NewLink, titleOf, useFirstField, useOpener } from "./teamParts";
import { When } from "./Threads";
import { ask, Group } from "./ui";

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
    api("links").then(set, (e) => fail(e.message));
  }, []);
  async function run(work: () => Promise<void>) {
    if (busy) return;
    wait(true);
    fail("");
    try {
      await work();
    } catch (e: any) {
      fail(e.message);
    }
    wait(false);
  }
  const open = links?.filter((x) => x.state === "open"),
    ended = links?.filter((x) => x.state !== "open");
  return (
    <Group
      title="Reader links"
      name="reader-links"
      hint={`For beta readers without an account. A link opens ${titleOf(s.p)} on a page made for reading, and nothing else.`}
      action={
        !form && (
          <button
            ref={opener}
            onClick={() => {
              show(true);
              reveal("");
            }}
          >
            New reader link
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
          about="The link is ready. Send it to your reader."
          done={() => {
            reveal("");
            back();
          }}
        />
      )}
      {!!open?.length && (
        <ul className="team-list" aria-label="Reader links that work">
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
                        title: "End this link?",
                        body: "Whoever is reading with it is shown out at once. Their comments stay.",
                        confirm: "End link",
                        danger: true,
                      })
                    )
                      await run(async () => {
                        set(await api("links/" + x.id, "DELETE"));
                        back();
                      });
                  }}
                >
                  End link
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {!!ended?.length && (
        <details>
          <summary>Links that ended</summary>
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
          See the page as readers do
        </a>
      )}
    </Group>
  );
}

function About({ link }: { link: ReaderLink }) {
  const names = [...new Set(link.visitors.map((x) => x.name))];
  return (
    <div>
      <strong dir="auto">{link.name || "Readers give their name"}</strong>
      <small>
        {link.role === "viewer" ? "Can read" : "Can read and comment"}
        {link.chapters &&
          ` · ${link.chapters.length} ${link.chapters.length === 1 ? "chapter" : "chapters"}`}
        {link.passcode && " · with a passcode"}
      </small>
      <small>
        {link.used ? (
          <>
            Last used <When at={new Date(link.used).toISOString()} />
            {!link.name && names.length > 0 && (
              <>
                {" by "}
                <span dir="auto">{names.slice(0, 5).join(", ")}</span>
                {names.length > 5 && ` and ${names.length - 5} more`}
              </>
            )}
          </>
        ) : (
          "Not opened yet"
        )}
      </small>
      <small>
        {link.state === "open"
          ? "Works until " + day(link.expires)
          : link.state === "expired"
            ? "Expired on " + day(link.expires)
            : "Ended"}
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
        Name of the reader
        <input
          name="name"
          maxLength={40}
          autoComplete="off"
          placeholder="Leave empty to ask for a name"
        />
      </label>
      <label>
        They can
        <select name="role" defaultValue="commenter">
          <option value="viewer">Read</option>
          <option value="commenter">Read and comment</option>
        </select>
        <small>
          People who comment also see all open comments in these chapters, yours
          included.
        </small>
      </label>
      <label>
        The link works for
        <select name="days" defaultValue="30">
          <option value="7">7 days</option>
          <option value="30">30 days</option>
          <option value="90">90 days</option>
          <option value="365">1 year</option>
        </select>
      </label>
      <label>
        Passcode
        <input
          name="passcode"
          minLength={6}
          maxLength={64}
          autoComplete="off"
          placeholder="Optional, at least 6 characters"
        />
        <small>
          Tell it to your reader another way, not in the same message.
        </small>
      </label>
      <label>
        <input
          type="checkbox"
          checked={some}
          onChange={(e) => limit(e.target.checked)}
        />
        Only some chapters
      </label>
      {some && (
        <fieldset className="team-chapters">
          <legend className="hidden-label">Chapters for this link</legend>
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
                {i + 1}. {c.title.trim() || "Untitled chapter"}
              </span>
            </label>
          ))}
        </fieldset>
      )}
      <div className="flow">
        <button className="primary" disabled={busy || (some && !chosen.size)}>
          Create link
        </button>
        <button type="button" onClick={cancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
