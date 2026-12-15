import { Install } from "./Mobile";
import { fromFountain, fountain } from "../server/fountain";
import { ProviderInfo } from "./Composer";
import { Controls } from "./Controls";
import { lazy, Suspense } from "react";
import { version } from "../package.json";
const Shared = lazy(() =>
  import("./Shared").then((m) => ({ default: m.Shared })),
);
import { Preferences, Trash, Structures, Drafts, discard } from "./Workspace";
import { TemplatePicker } from "./World";
import { LocalCopy, Team } from "./Team";
import { Details, Compare, Projects } from "./Planning";
import { book } from "./store";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  X,
  Download,
  Upload,
  ArrowUp,
  ArrowDown,
  Trash2,
  Plus,
} from "lucide-react";
import {
  id,
  newAct,
  newChapter,
  newScene,
  outline,
  type Project,
} from "../server/model";
import { api, today, download, type Studio, type Snapshot } from "./store";
import { move } from "./Library";
import { marked } from "marked";
import DOMPurify from "dompurify";

function Connections() {
  const [generation, refresh] = useState(0);
  return (
    <div className="connection-guide stack">
      <p>
        Choose how to work with the assistant. Writing, planning and exports
        work without a model.
      </p>
      <section>
        <div className="bar">
          <h3>This workspace</h3>
          <button onClick={() => refresh((g) => g + 1)}>Recheck</button>
        </div>
        <div aria-live="polite">
          <ProviderInfo key={generation} allowPair />
        </div>
      </section>
      <details open>
        <summary>Use a Codex or Claude subscription</summary>
        <ol>
          <li>
            Download Desktop Bridge {version} from the Releases page. Run the
            Windows installer or extract the portable archive for Windows or
            Linux.
          </li>
          <li>
            Install Codex or Claude Code and sign in to the provider you want to
            use.
          </li>
          <li>
            Open Script Orchard Desktop Bridge from Start, run{" "}
            <code>ScriptOrchard.exe</code> on portable Windows or{" "}
            <code>./script-orchard-desktop-bridge.sh</code> on Linux. For a
            remote server, edit <code>bridge.json</code> (copy the example if
            needed) and set <code>appUrl</code> to your HTTPS address or
            configure <code>ssh</code> and <code>port</code>. Use{" "}
            <code>tokenFile</code> only if the server requires a bridge token.
            Remote HTTP requires explicit <code>allowInsecureHttp</code> consent
            and exposes passwords and writing in transit.
          </li>
          <li>
            Choose Open workspace from the tray and sign in as owner. In
            Assistant, choose a model and review the context before sending.
          </li>
        </ol>
        <small>
          The tray shows provider status and checks GitHub Releases daily.
          Choose Update now or enable automatic installation. Use{" "}
          <code>--check</code> with the command-line launcher for diagnostics.
          To use subscriptions on the website or phone, open Connect AI from
          the SSH bridge workspace and choose Pair subscriptions. For manual
          setup see OPERATIONS.md. Keep the computer awake and
          sign in as owner. Provider usage limits apply.
        </small>
      </details>
      <details>
        <summary>Use Ollama</summary>
        <p>
          Start Ollama with a writing model on the server or the computer
          running the bridge. Return to Assistant and choose Refresh models.
        </p>
      </details>
      <details>
        <summary>Prepare prompts manually</summary>
        <p>
          In Assistant, type a question and choose Use Codex or Claude manually.
          Review the prompt, copy it into your provider’s app and paste the
          reply back to save it in Chats.
        </p>
      </details>
    </div>
  );
}
export function Dialogs({ s }: { s: Studio }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { modal, show, p, update, row, go } = s;
  const close = () => show("");
  const [readingSize, font] = useState(
    () => Number(localStorage.getItem("reading-size")) || s.size,
  );
  const [paper, tone] = useState(
    () => localStorage.getItem("reading-tone") || "Theme",
  );
  const [scope, setScope] = useState("all");
  const reading =
    modal === "Full manuscript"
      ? s.rows.filter(
          (r) =>
            scope === "all" || scope === r.act.id || scope === r.chapter.id,
        )
      : [];
  const wordCount = reading.reduce((total, { scene }) => {
    if (!scene.html)
      return total + scene.body.split(/\s+/).filter(Boolean).length;
    const root = DOMPurify.sanitize(scene.body, {
      RETURN_DOM: true,
      FORBID_TAGS: ["img", "svg", "style"],
    });
    if (!root) return total;
    root
      .querySelectorAll("br,p,li,h1,h2,h3,div")
      .forEach((el) => el.after(" "));
    return total + (root.textContent || "").split(/\s+/).filter(Boolean).length;
  }, 0);
  useEffect(() => {
    const dialog = ref.current;
    const trigger = document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus({ preventScroll: true });
    };
  }, []);
  function add(type: string) {
    const act = newAct(),
      chapter = newChapter(),
      scene = newScene();
    update((copy) => {
      const a = copy.acts[row.ai];
      if (type === "Act") copy.acts.push(act);
      if (type === "Chapter") a.chapters.push(chapter);
      if (type === "Scene")
        a.chapters[row.ci].scenes.splice(row.si + 1, 0, scene);
    });
    go(
      type === "Act"
        ? act.chapters[0].scenes[0].id
        : type === "Chapter"
          ? chapter.scenes[0].id
          : scene.id,
    );
    s.open(
      type,
      type === "Act" ? act.id : type === "Chapter" ? chapter.id : scene.id,
    );
  }
  return (
    <dialog
      ref={ref}
      aria-label={modal}
      onCancel={close}
      className={
        modal === "Co-write" || modal === "Full manuscript" ? "wide" : ""
      }
    >
      <div className="bar">
        <h2>{modal}</h2>
        <button title="Close" onClick={close}>
          <X />
        </button>
      </div>
      {modal === "Full manuscript" && (
        <div className="flow reader-scope">
          <button
            aria-label="Smaller reading text"
            disabled={readingSize <= 15}
            onClick={() => {
              font(readingSize - 1);
              localStorage.setItem("reading-size", String(readingSize - 1));
            }}
          >
            A−
          </button>
          <button
            aria-label="Larger reading text"
            disabled={readingSize >= 34}
            onClick={() => {
              font(readingSize + 1);
              localStorage.setItem("reading-size", String(readingSize + 1));
            }}
          >
            A+
          </button>
          <select
            aria-label="Reading background"
            value={paper}
            onChange={(e) => {
              tone(e.target.value);
              localStorage.setItem("reading-tone", e.target.value);
            }}
          >
            {["Theme", "Paper", "Night"].map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
          <select
            aria-label="Reading scope"
            value={scope}
            onChange={(e) => setScope(e.target.value)}
          >
            <option value="all">Full manuscript</option>
            {p.acts.map((a, i) => (
              <optgroup label={"Act " + (i + 1) + " " + a.title} key={a.id}>
                <option value={a.id}>Full act {i + 1}</option>
                {a.chapters.map((c) => (
                  <option key={c.id} value={c.id}>
                    Chapter {s.rows.find((r) => r.chapter.id === c.id)?.n}{" "}
                    {c.title}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <small role="status">
            {reading.length} {reading.length === 1 ? "scene" : "scenes"} ·{" "}
            {wordCount.toLocaleString()} words · ~{Math.ceil(wordCount / 210)}{" "}
            min read
          </small>
        </div>
      )}
      {modal === "Connect AI" ? (
        <Connections />
      ) : modal === "Co-write" ? (
        <Suspense fallback={<p role="status">Joining shared draft…</p>}>
          <Shared s={s} />
        </Suspense>
      ) : modal === "Drafts" ? (
        <Drafts s={s} />
      ) : modal === "Projects" ? (
        <Projects s={s} />
      ) : modal === "Add to outline" ? (
        <div className="stack">
          <Structures s={s} />
          {["Scene", "Chapter", "Act"].map((k, i) => (
            <button key={k} onClick={() => add(k)}>
              <Plus />
              {
                [
                  "Scene after the current scene",
                  "Chapter in Act " + (row.ai + 1),
                  "Act at the end",
                ][i]
              }
            </button>
          ))}
        </div>
      ) : modal === "Full manuscript" ? (
        <div
          className="reader"
          key={scope}
          data-tone={paper}
          style={{ fontSize: readingSize }}
        >
          {reading.map((r) => (
            <section key={r.scene.id}>
              {!r.si && (
                <h2>
                  Chapter {r.n} {r.chapter.title}
                </h2>
              )}
              <button
                title="Edit scene in manuscript"
                onClick={() => {
                  go(r.scene.id);
                  close();
                }}
              >
                {r.scene.title || "Scene " + (r.si + 1)}
              </button>
              <div
                dangerouslySetInnerHTML={{
                  __html: DOMPurify.sanitize(
                    r.scene.html
                      ? r.scene.body
                      : marked.parse(r.scene.body, { async: false }),
                    { FORBID_TAGS: ["img", "style", "svg"] },
                  ),
                }}
              />
            </section>
          ))}
        </div>
      ) : modal === "Settings" ? (
        <div className="stack">
          <Install />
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
          <small className="release-info">
            Script Orchard {version}{" "}
            <a href="/license.txt" target="_blank" rel="noopener">
              AGPLv3
            </a>{" "}
            <a href="/api/source" download>
              Source code
            </a>
          </small>
          <Preferences />
          {s.user.role === "owner" && (
            <button onClick={() => show("Connect AI")}>Connect AI</button>
          )}
          <Controls s={s} />
          <Trash s={s} />
          <LocalCopy s={s} />
          {s.user.role === "owner" && <Team />}
          <button onClick={() => show("Project")}>
            {p.title} · Edit project
          </button>
          <button onClick={() => show("Full manuscript")}>
            Read full manuscript
          </button>
          <button onClick={() => show("Export")}>Import or export</button>
          <button onClick={() => show("History")}>Revision history</button>
          <button
            onClick={async () => {
              try {
                await s.save();
                await api("logout", "POST");
                location.reload();
              } catch {
                close();
              }
            }}
          >
            Sign out
          </button>
        </div>
      ) : modal === "History" || modal === "Export" ? (
        <Transfer s={s} />
      ) : (
        <Edit s={s} />
      )}
    </dialog>
  );
}

function Transfer({ s }: { s: Studio }) {
  const [history, list] = useState<
      { id: number; created: string; label: string }[]
    >([]),
    [error, fail] = useState("");
  const [preview, set] = useState<Project>();
  const [busy, wait] = useState(false);
  const importing = s.modal === "Export";
  async function run(task: () => Promise<void>) {
    wait(true);
    fail("");
    try {
      await task();
    } catch (e: any) {
      fail(e.message);
    } finally {
      wait(false);
    }
  }
  async function refresh(label?: string) {
    await s.save(label);
    list(await api("history"));
  }
  useEffect(() => {
    if (!importing) void run(() => refresh());
  }, []);
  return (
    <div className="stack">
      {error && <p role="alert">{error}</p>}
      {preview ? (
        <>
          <strong>{preview.title}</strong>
          {!importing &&
            outline(preview).some((r) => r.scene.id === s.row.scene.id) && (
              <button
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const old = outline(preview).find(
                      (r) => r.scene.id === s.row.scene.id,
                    )!.scene;
                    await s.save("Snapshot");
                    s.update((p) => {
                      const dest = outline(p).find(
                        (r) => r.scene.id === old.id,
                      );
                      if (!dest) throw Error("The scene was removed.");
                      dest.chapter.scenes[dest.si] = structuredClone(old);
                    });
                    await s.save("Snapshot");
                    s.show("");
                  })
                }
              >
                Restore current scene only
              </button>
            )}
          <Compare before={preview} after={s.p} />
          <p>
            {outline(preview).length} scenes · {preview.entries.length} entries
            · {preview.snippets.length} snippets · {preview.chats.length} chats
          </p>
          <p>
            This will replace your workspace. A copy of the current revision
            will remain in History. Existing shared Codex entries keep their
            current universe values.
          </p>
          <button
            className="primary"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await s.save();
                s.replace(preview, importing ? "Import" : "Restore");
              })
            }
          >
            {importing ? "Import project" : "Restore project"}
          </button>
          <button onClick={() => set(undefined)}>Back</button>
        </>
      ) : importing ? (
        <>
          <button onClick={() => download(s.p)}>
            <Download />
            Project data (.json)
          </button>
          <button
            disabled={busy}
            onClick={() =>
              run(async () => {
                await s.save();
                location.assign("/api/manuscript?book=" + book);
              })
            }
          >
            <Download />
            Manuscript (.md)
          </button>
          <button
            disabled={busy}
            onClick={() =>
              run(async () => {
                await s.save();
                location.assign("/api/word?book=" + book);
              })
            }
          >
            <Download />
            Word (.docx)
          </button>
          {["pdf", "epub"].map((ext) => (
            <button
              key={ext}
              onClick={() =>
                run(async () => {
                  await s.save();
                  location.assign("/api/" + ext + "?book=" + book);
                })
              }
            >
              <Download />
              {ext.toUpperCase()} manuscript
            </button>
          ))}
          <button
            onClick={() => {
              const file = fountain(s.p, (x) => {
                if (!x.html) return x.body;
                const root = DOMPurify.sanitize(x.body, { RETURN_DOM: true })!;
                root
                  .querySelectorAll("br")
                  .forEach((el) => el.replaceWith("\n"));
                root
                  .querySelectorAll("p,li,h1,h2,h3")
                  .forEach((el) => el.append("\n\n"));
                return root.textContent?.trim() || "";
              });
              const a = document.createElement("a");
              a.href = URL.createObjectURL(
                new Blob([file], { type: "text/plain" }),
              );
              a.download = s.p.title + ".fountain";
              a.click();
              setTimeout(() => URL.revokeObjectURL(a.href), 1000);
            }}
          >
            Screenplay (.fountain)
          </button>
          <small>
            Project JSON includes the current text and image references. For
            revision history and original images, use Settings → Server backups.
          </small>
          <hr />
          <h3>
            <Upload /> Import project
          </h3>
          <label>
            Word DOCX, Script Orchard JSON, NovelCrafter Markdown ZIP or
            Fountain
            <input
              type="file"
              accept=".zip,.json,.docx,.fountain"
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file)
                  void run(async () =>
                    set(
                      /\.fountain$/i.test(file.name)
                        ? fromFountain(await file.text())
                        : await api<Project>("preview", "POST", file),
                    ),
                  );
              }}
            />
          </label>
        </>
      ) : (
        <>
          <button
            disabled={busy}
            onClick={() => run(() => refresh("Snapshot"))}
          >
            <Plus />
            Keep a snapshot
          </button>
          {history.map((h) => (
            <button
              key={h.id}
              disabled={busy}
              onClick={() =>
                run(async () =>
                  set((await api<Snapshot>("history/" + h.id)).project),
                )
              }
            >
              #{h.id} · {h.label}{" "}
              <small>{new Date(h.created).toLocaleString()}</small>
            </button>
          ))}
        </>
      )}
    </div>
  );
}
const split = (v: string) =>
  v
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
function Edit({ s }: { s: Studio }) {
  const { modal: k, target, p, update, show } = s;
  const [confirm, ask] = useState(false);
  const entry = p.entries.find((x) => x.id === target),
    note = p.snippets.find((x) => x.id === target),
    chat = p.chats.find((x) => x.id === target);
  const [detail, setDetail] = useState<
    Partial<import("../server/model").Entry>
  >(() => ({
    voice: entry?.voice,
    parent: entry?.parent,
    knowledge: entry?.knowledge,
    portrait: entry?.portrait,
    shared: entry?.shared,
    relations: entry?.relations,
    fields: entry?.fields,
    progression: entry?.progression,
  }));
  const initial = useRef(JSON.stringify(s.p));
  const record = entry || note || chat;
  const groups = [
    p.acts,
    ...p.acts.map((a) => a.chapters),
    ...p.acts.flatMap((a) => a.chapters.map((c) => c.scenes)),
  ];
  const group = groups.find((g) => g.some((e) => e.id === target));
  const idx = group?.findIndex((e) => e.id === target) ?? -1;
  const item = group?.[idx];
  const scene = s.rows.find((r) => r.scene.id === target)?.scene;
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (
      initial.current !== JSON.stringify(s.p) &&
      !window.confirm(
        "The project changed while you were editing. Save your form over the current fields?",
      )
    )
      return;
    const form = new FormData(e.currentTarget);
    const get = (name: string) => String(form.get(name) || "");
    const title = get("title").trim();
    update((copy) => {
      if (k === "Project") {
        copy.title = title;
        copy.author = get("author");
        return;
      }
      if (k === "Codex entry") {
        const data = {
          id: target || id(),
          title,
          ...detail,
          category: get("category").trim() || "Other",
          body: get("body"),
          aliases: split(get("aliases")),
          tags: split(get("tags")),
          always: form.has("always"),
          manual: form.has("manual"),
        };
        if (entry)
          Object.assign(
            copy.entries.find((x) => x.id === target)!,
            data,
          );
        else copy.entries.push(data);
      } else if (k === "Snippet") {
        const data = {
          id: target || id(),
          title,
          body: get("body"),
          date: note?.date || today(),
          pinned: form.has("pinned"),
        };
        if (note)
          Object.assign(
            copy.snippets.find((x) => x.id === target)!,
            data,
          );
        else copy.snippets.unshift(data);
      } else if (chat)
        Object.assign(
          copy.chats.find((x) => x.id === target)!,
          { title, pinned: form.has("pinned") },
        );
      else
        for (const r of outline(copy)) {
          if (r.act.id === target) r.act.title = title;
          if (r.chapter.id === target) r.chapter.title = title;
          if (r.scene.id === target) {
            r.scene.title = title;
            r.scene.summary = get("summary");
          }
        }
    });
    show("");
  }
  function remove() {
    update((p) => discard(p, target));
    if (chat && s.chat === target) s.setChat("");
    show("");
  }
  if (confirm)
    return (
      <div className="stack">
        <p>
          Remove {record?.title || item?.title || k} and all its contents from
          the project?
        </p>
        <button className="danger" onClick={remove}>
          Remove
        </button>
        <button onClick={() => ask(false)}>Cancel</button>
      </div>
    );
  return (
    <form className="stack" onSubmit={submit}>
      <label>
        {k === "Codex entry" ? "Name" : "Title"}
        <input
          name="title"
          autoFocus
          defaultValue={
            k === "Project" ? p.title : record?.title || item?.title
          }
          required={["Project", "Codex entry"].includes(k)}
        />
      </label>
      {k === "Project" && (
        <button type="button" onClick={() => s.open("Projects")}>
          Projects and collaboration
        </button>
      )}
      {k === "Project" && (
        <label>
          Author
          <input name="author" defaultValue={p.author} />
        </label>
      )}
      {k === "Codex entry" && (
        <>
          {!entry && <TemplatePicker s={s} set={setDetail} />}
          <label>
            Category
            <input
              name="category"
              list="groups"
              defaultValue={entry?.category || "Characters"}
            />
          </label>
          <datalist id="groups">
            {[
              ...new Set([
                "Characters",
                "Locations",
                "Factions",
                "Objects/Items",
                "Lore",
                "Framework",
                ...p.entries.map((e) => e.category),
              ]),
            ].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </datalist>
          <label>
            Aliases, comma separated
            <input name="aliases" defaultValue={entry?.aliases.join(", ")} />
          </label>
          <label>
            Tags, comma separated
            <input name="tags" defaultValue={entry?.tags.join(", ")} />
          </label>
          <label>
            <input
              type="checkbox"
              name="always"
              defaultChecked={entry?.always}
            />
            Always include in AI context
          </label>
          <label>
            <input
              type="checkbox"
              name="manual"
              defaultChecked={entry?.manual}
            />
            Skip automatic matching for AI
          </label>
          <Details s={s} data={detail} set={setDetail} />
        </>
      )}
      {scene && (
        <label>
          Summary
          <textarea name="summary" rows={6} defaultValue={scene.summary} />
        </label>
      )}
      {["Chat", "Snippet"].includes(k) && (
        <label>
          <input
            name="pinned"
            type="checkbox"
            defaultChecked={chat?.pinned || note?.pinned}
          />
          Pin to top
        </label>
      )}
      {["Codex entry", "Snippet"].includes(k) && (
        <label>
          {entry || k === "Codex entry" ? "Description" : "Text"}
          <textarea
            name="body"
            rows={k === "Snippet" ? 13 : 7}
            defaultValue={entry?.body || note?.body}
          />
        </label>
      )}
      <div className="buttons">
        {(record || (group && group.length > 1)) && (
          <button type="button" title="Remove" onClick={() => ask(true)}>
            <Trash2 />
          </button>
        )}
        {group &&
          [-1, 1].map((d) => (
            <button
              key={d}
              type="button"
              title={d < 0 ? "Move up" : "Move down"}
              disabled={!group[idx + d]}
              onClick={() => update((p) => move(p, target, group[idx + d].id))}
            >
              {d < 0 ? <ArrowUp /> : <ArrowDown />}
            </button>
          ))}
        <div className="grow" />
        <button type="button" onClick={() => show("")}>
          Cancel
        </button>
        <button className="primary">Save</button>
      </div>
    </form>
  );
}
