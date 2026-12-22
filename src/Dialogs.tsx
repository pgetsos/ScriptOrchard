import { locked, seal, unlock, saveFile } from "./portable";
import policy from "../packaging/standalone/policy.json";
import { projectAddress } from "./route";
import { fileTokens, desktopFile, takeImport } from "./Desktop";
import { fromFountain, fountain } from "../shared/fountain";
import { ProviderInfo, RecheckProviders } from "./Providers";
import { ApiEndpoint } from "./ApiEndpoint";
import { lazy, Suspense, useEffectEvent } from "react";
import { version } from "../package.json";
const Shared = lazy(() =>
  import("./Shared").then((m) => ({ default: m.Shared })),
);
import { Drafts } from "./Drafts";
import { Structures } from "./Structures";
import { discard } from "./Trash";
import { Dictionaries } from "./Proofread";
import { CodexEditor, NewEntry } from "./Codex";
import { Group, leaveDraft, notify, sceneLabel, Toasts } from "./ui";
import { Compare } from "./Planning";
import { book } from "./store";
import { useEffect, useRef, useState } from "react";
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
} from "../shared/model";
import { api, today, download, type Studio, type Snapshot } from "./store";
import { move } from "./Library";
import { marked } from "marked";
import DOMPurify from "dompurify";
import { manuscriptWords } from "../shared/text";

export function Connections() {
  return (
    <div className="connection-guide stack">
      <Group
        title={window.orchard ? "Your assistants" : "This workspace"}
        hint="Choose a connected model in Assistant. Writing, planning and exports work without one."
        action={<RecheckProviders />}
      >
        <div aria-live="polite">
          <ProviderInfo allowPair />
        </div>
      </Group>
      <h3 className="settings-heading">
        {window.orchard ? "Other ways to connect" : "Ways to connect"}
      </h3>
      {!window.orchard && (
        <details open>
          <summary>Use a Codex or Claude subscription</summary>
          <ol>
            <li>
              Download Desktop Bridge {version} from the Releases page. Run the
              Windows installer or extract the portable archive for Windows or
              Linux.
            </li>
            <li>
              Install Codex or Claude Code and sign in to the provider you want
              to use.
            </li>
            <li>
              Open Script Orchard Desktop Bridge from Start, run{" "}
              <code>ScriptOrchard.exe</code> on portable Windows or{" "}
              <code>./script-orchard-desktop-bridge.sh</code> on Linux. For a
              remote server, edit <code>bridge.json</code> (copy the example if
              needed) and set <code>appUrl</code> to your HTTPS address or
              configure <code>ssh</code> and <code>port</code>. Use{" "}
              <code>tokenFile</code> only if the server requires a bridge token.
              Remote HTTP requires explicit <code>allowInsecureHttp</code>{" "}
              consent and exposes passwords and writing in transit.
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
            setup see OPERATIONS.md. Keep the computer awake and sign in as
            owner. Provider usage limits apply.
          </small>
        </details>
      )}
      <ApiEndpoint />
      {!window.orchard && (
        <details>
          <summary>Use Ollama</summary>
          <p>
            Start Ollama with a writing model on the server or the computer
            running the bridge. Return to Assistant and choose Refresh models.
          </p>
        </details>
      )}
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
function HostedWorkspace({ close }: { close: () => void }) {
  const [address, type] = useState(
    () => localStorage.getItem("hosted-address") || "",
  );
  const [busy, wait] = useState(false),
    [error, fail] = useState("");
  return (
    <form
      className="stack hosted-form"
      onSubmit={async (e) => {
        e.preventDefault();
        wait(true);
        fail("");
        try {
          await window.orchard!.hosted(address);
          localStorage.setItem("hosted-address", address.trim());
          close();
        } catch (e: any) {
          fail(e.message);
          wait(false);
        }
      }}
    >
      <p>
        Work on a Script Orchard server that you or your team run. It opens in
        its own window, where you sign in to that server.
      </p>
      <label>
        Server address
        <input
          autoFocus
          required
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="writer.example.org"
          value={address}
          onChange={(e) => type(e.target.value)}
        />
      </label>
      <small>
        The hosted window needs a connection and cannot save offline drafts.
        Projects on this computer stay separate.
      </small>
      {error && <p role="alert">{error}</p>}
      <div className="buttons flow">
        <div className="grow" />
        <button type="button" className="secondary" onClick={close}>
          Cancel
        </button>
        <button className="primary" disabled={busy || !address.trim()}>
          {busy ? "Connecting…" : "Connect"}
        </button>
      </div>
    </form>
  );
}
export function Dialogs({ s }: { s: Studio }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { modal, show, p, update, row, go } = s;
  const dirty = s.modalDirty;
  const close = () => show("");
  // Edits save as you type; only an unsaved new draft needs a check.
  const requestClose = () => leaveDraft(dirty, close);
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
  // The same count as the editor footer, Board and Review.
  const wordCount = manuscriptWords(reading.map((r) => r.scene));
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
      data-workspace-dialog=""
      ref={ref}
      aria-label={modal}
      onCancel={(e) => {
        e.preventDefault();
        void requestClose();
      }}
      // Browsers may force-close after repeated Escape presses; keep state in step.
      onClose={() => {
        if (ref.current?.isConnected && !ref.current.open) close();
      }}
      className={
        modal === "Co-write" ||
        modal === "Full manuscript" ||
        (modal === "Codex entry" && !!s.target)
          ? "wide"
          : ""
      }
    >
      <div className="bar">
        <h2>{modal}</h2>
        <button title="Close" onClick={() => void requestClose()}>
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
      ) : modal === "Hosted workspace" ? (
        <HostedWorkspace close={close} />
      ) : modal === "Co-write" ? (
        <Suspense fallback={<p role="status">Joining shared draft…</p>}>
          <Shared s={s} />
        </Suspense>
      ) : modal === "Drafts" ? (
        <Drafts s={s} />
      ) : modal === "Languages and dictionaries" ? (
        <Dictionaries s={s} />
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
                {sceneLabel(r)}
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
      ) : modal === "History" || modal === "Export" ? (
        <Transfer s={s} />
      ) : (
        <Edit s={s} dirty={dirty} close={close} />
      )}
      <Toasts />
    </dialog>
  );
}

function Transfer({ s }: { s: Studio }) {
  const [history, list] = useState<
      { id: number; created: string; label: string; unreadable?: true }[]
    >([]),
    [error, fail] = useState("");
  const [preview, set] = useState<Project>();
  const [busy, wait] = useState(false);
  const importing = s.modal === "Export";
  const [phrase, secret] = useState(""),
    [again, repeat] = useState(""),
    [encrypted, protect] = useState(false),
    [sealed, hold] = useState<File>(),
    [archive, pack] = useState<{
      format: string;
      project: Project;
      media: unknown[];
    }>();
  const [fileToken, linkFile] = useState<string>();
  async function importPortable(link: boolean) {
    await s.save();
    const { id } = await api("projects/portable", "POST", archive);
    if (link && fileToken) await window.orchard!.bind(id, fileToken);
    location.assign(projectAddress(id));
  }
  async function portable() {
    if (encrypted && (!phrase || phrase !== again))
      throw Error("Enter a matching passphrase twice.");
    await s.save();
    const data = await api("portable");
    const raw = new TextEncoder().encode(JSON.stringify(data)).buffer;
    saveFile(
      encrypted
        ? await seal(raw, phrase)
        : new Blob([raw], { type: "application/octet-stream" }),
      "ScriptOrchard-" +
        new Date().toISOString().slice(0, 10) +
        (encrypted ? "-locked" : "") +
        ".scriptorchard",
    );
    secret("");
    repeat("");
  }
  async function inspect(file: File, password?: string) {
    if (file.size > policy.portableLimit)
      throw Error("Choose a portable project up to 128 MiB.");
    const data = await file.arrayBuffer();
    const secure = locked(new Uint8Array(data));
    if (secure && password === undefined) {
      secret("");
      hold(file);
      return;
    }
    const input = JSON.parse(
      new TextDecoder().decode(secure ? await unlock(data, password!) : data),
    );
    if (input.format !== "ScriptOrchard/1" || !Array.isArray(input.media))
      throw Error("Unsupported portable file.");
    const { schema } = await import("../shared/schema");
    if (!schema.safeParse(input.project).success)
      throw Error("Invalid project data.");
    linkFile(fileTokens.get(file));
    pack({ format: input.format, project: input.project, media: input.media });
    set(input.project);
    hold(undefined);
    secret("");
    repeat("");
  }
  async function previewFile(file: File) {
    pack(undefined);
    if (/\.scriptorchard$/i.test(file.name)) return inspect(file);
    set(
      /\.fountain$/i.test(file.name)
        ? fromFountain(await file.text())
        : await api<Project>("preview", "POST", file),
    );
  }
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
  const load = useEffectEvent(() => {
    if (!importing) void run(() => refresh());
    else {
      const file = takeImport();
      if (file) void run(() => previewFile(file));
    }
  });
  useEffect(() => load(), []);
  return (
    <div className="stack">
      {error && <p role="alert">{error}</p>}
      {sealed ? (
        <>
          <label>
            Backup passphrase
            <input
              type="password"
              value={phrase}
              onChange={(e) => secret(e.target.value)}
            />
          </label>
          <button
            disabled={busy}
            onClick={() => run(() => inspect(sealed, phrase))}
          >
            Unlock backup
          </button>
          <button
            onClick={() => {
              hold(undefined);
              secret("");
            }}
          >
            Cancel
          </button>
        </>
      ) : preview ? (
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
          <Compare gameTools={s.gameTools} before={preview} after={s.p} />
          <p>
            {outline(preview).length} scenes · {preview.entries.length} entries
            · {preview.snippets.length} snippets · {preview.chats.length} chats
          </p>
          {archive ? (
            <>
              <p>
                Includes {archive.media.length} media files. Opens as an
                independent project. The current project stays intact.
              </p>
              <button
                className="primary"
                disabled={busy || s.user.role !== "owner"}
                onClick={() => run(() => importPortable(false))}
              >
                Import as new project
              </button>
              {fileToken && s.user.role === "owner" && (
                <>
                  <button
                    disabled={busy}
                    onClick={() => run(() => importPortable(true))}
                  >
                    Open linked file
                  </button>
                  <small>
                    Work in a new local project. Use File → Save to linked
                    project file to update the original during this session.
                  </small>
                </>
              )}
              {s.user.role !== "owner" && (
                <small>Only the workspace owner can create projects.</small>
              )}
            </>
          ) : (
            <>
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
            </>
          )}
          <button
            onClick={() => {
              set(undefined);
              pack(undefined);
            }}
          >
            Back
          </button>
        </>
      ) : importing ? (
        <>
          <h3>Portable project</h3>
          <small>
            Current project with linked media, up to 128 MiB. Keep a workspace
            backup for earlier revisions and accounts.
          </small>
          <label>
            <input
              type="checkbox"
              checked={encrypted}
              onChange={(e) => protect(e.target.checked)}
            />{" "}
            Encrypt portable backup
          </label>
          {encrypted && (
            <>
              <label>
                Backup passphrase
                <input
                  type="password"
                  autoComplete="new-password"
                  value={phrase}
                  onChange={(e) => secret(e.target.value)}
                />
              </label>
              <label>
                Repeat passphrase
                <input
                  type="password"
                  autoComplete="new-password"
                  value={again}
                  onChange={(e) => repeat(e.target.value)}
                />
              </label>
              <small>
                Use 12 or more characters. A lost passphrase cannot be
                recovered.
              </small>
            </>
          )}
          <button
            className="primary"
            disabled={busy}
            onClick={() => run(portable)}
          >
            Save portable project (.scriptorchard)
          </button>
          <button onClick={() => run(() => download(s.p))}>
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
          {s.preset === "screen" && (
            <button
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await s.save();
                  location.assign(
                    "/api/pdf?layout=screenplay&book=" +
                      encodeURIComponent(book),
                  );
                })
              }
            >
              <Download />
              Screenplay (.pdf)
            </button>
          )}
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
              const file = fountain(s.p);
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
            revision history and original images, use Settings →{" "}
            {window.orchard
              ? "Workspace → Back up and restore"
              : "Server backups"}
            .
          </small>
          <hr />
          <h3>
            <Upload /> Import project
          </h3>
          <label>
            Portable project, Word DOCX, Script Orchard JSON, NovelCrafter
            Markdown ZIP or Fountain
            {window.orchard ? (
              <button
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const file = await desktopFile();
                    if (file) await previewFile(file);
                  })
                }
              >
                Choose file…
              </button>
            ) : (
              <input
                type="file"
                accept=".scriptorchard,.zip,.json,.docx,.fountain"
                disabled={busy}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void run(() => previewFile(file));
                }}
              />
            )}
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
              disabled={busy || h.unreadable}
              onClick={() =>
                run(async () => {
                  try {
                    set((await api<Snapshot>("history/" + h.id)).project);
                  } catch (e: any) {
                    if (e.status !== 404) throw e;
                    list(await api("history"));
                    throw Error(
                      "This version is damaged and can't be opened. Choose another one.",
                    );
                  }
                })
              }
            >
              #{h.id} · {h.label}{" "}
              <small>
                {new Date(h.created).toLocaleString()}
                {h.unreadable && " · Damaged, can't be opened"}
              </small>
            </button>
          ))}
        </>
      )}
    </div>
  );
}
function Edit({
  s,
  dirty,
  close,
}: {
  s: Studio;
  dirty: { current: boolean };
  close: () => void;
}) {
  const { modal: k, target, p, update } = s;
  const viewer = s.user.role === "viewer";
  if (k === "Codex entry")
    return target ? (
      <CodexEditor s={s} entry={target} compact />
    ) : (
      <NewEntry
        s={s}
        dirty={dirty}
        done={(key) => s.open("Codex entry", key)}
      />
    );
  if (k === "Snippet" && !target)
    return <NewSnippet s={s} dirty={dirty} close={close} />;
  const note = p.snippets.find((x) => x.id === target),
    chat = p.chats.find((x) => x.id === target);
  const groups = [
    p.acts,
    ...p.acts.map((a) => a.chapters),
    ...p.acts.flatMap((a) => a.chapters.map((c) => c.scenes)),
  ];
  const group = groups.find((g) => g.some((e) => e.id === target));
  const idx = group?.findIndex((e) => e.id === target) ?? -1;
  const item = group?.[idx];
  const scene = s.rows.find((r) => r.scene.id === target)?.scene;
  const record = note || chat || item;
  if (k !== "Project" && !record)
    return <p className="empty-state">This item was removed.</p>;
  function set(field: "title" | "summary" | "body" | "author", value: string) {
    update((copy) => {
      if (k === "Project") {
        if (field === "title" || field === "author") copy[field] = value;
        return;
      }
      const x =
        copy.snippets.find((y) => y.id === target) ||
        copy.chats.find((y) => y.id === target) ||
        outline(copy)
          .flatMap((r) => [r.act, r.chapter, r.scene])
          .find((y) => y.id === target);
      if (x) Object.assign(x, { [field]: value });
    });
  }
  function pin(value: boolean) {
    update((copy) => {
      const x =
        copy.snippets.find((y) => y.id === target) ||
        copy.chats.find((y) => y.id === target);
      if (x) x.pinned = value;
    });
  }
  function remove() {
    const name = record?.title || k;
    if (chat && s.chat === target) s.setChat("");
    close();
    s.undoable(name + " moved to trash", (copy) => discard(copy, target));
  }
  return (
    <div className="stack">
      <label>
        Title
        <input
          autoFocus
          value={k === "Project" ? p.title : record?.title || ""}
          disabled={viewer}
          onChange={(e) => set("title", e.target.value)}
        />
      </label>
      {k === "Project" && (
        <>
          <label>
            Author
            <input
              value={p.author}
              disabled={viewer}
              onChange={(e) => set("author", e.target.value)}
            />
          </label>
          <button
            className="secondary self-start"
            type="button"
            onClick={() => s.open("Projects")}
          >
            Projects and collaboration
          </button>
        </>
      )}
      {scene && (
        <label>
          Summary
          <textarea
            rows={6}
            value={scene.summary}
            disabled={viewer}
            onChange={(e) => set("summary", e.target.value)}
          />
        </label>
      )}
      {(note || chat) && (
        <label className="inline-check">
          <input
            type="checkbox"
            checked={!!(chat?.pinned || note?.pinned)}
            disabled={viewer}
            onChange={(e) => pin(e.target.checked)}
          />
          Pin to top
        </label>
      )}
      {note && (
        <label>
          Text
          <textarea
            rows={13}
            value={note.body}
            disabled={viewer}
            onChange={(e) => set("body", e.target.value)}
          />
        </label>
      )}
      <div className="buttons flow">
        {(note || chat || (group && group.length > 1)) && (
          <button
            type="button"
            className="danger"
            disabled={viewer}
            onClick={remove}
          >
            <Trash2 /> Move to trash
          </button>
        )}
        {group &&
          [-1, 1].map((d) => (
            <button
              key={d}
              type="button"
              className="icon"
              title={d < 0 ? "Move up" : "Move down"}
              aria-label={d < 0 ? "Move up" : "Move down"}
              disabled={!group[idx + d] || viewer}
              onClick={() => update((p) => move(p, target, group[idx + d].id))}
            >
              {d < 0 ? <ArrowUp /> : <ArrowDown />}
            </button>
          ))}
        <div className="grow" />
        <small className="autosave-note">Changes save automatically</small>
        <button className="primary" onClick={close}>
          Done
        </button>
      </div>
    </div>
  );
}
function NewSnippet({
  s,
  dirty,
  close,
}: {
  s: Studio;
  dirty: { current: boolean };
  close: () => void;
}) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [pinned, setPinned] = useState(false);
  useEffect(() => {
    dirty.current = !!(title.trim() || body.trim());
    return () => {
      dirty.current = false;
    };
  }, [dirty, title, body]);
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        s.update((p) =>
          p.snippets.unshift({
            id: id(),
            title: title.trim(),
            body,
            date: today(),
            pinned,
          }),
        );
        dirty.current = false;
        close();
        notify("Snippet saved");
      }}
    >
      <label>
        Title
        <input
          autoFocus
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <label className="inline-check">
        <input
          type="checkbox"
          checked={pinned}
          onChange={(e) => setPinned(e.target.checked)}
        />
        Pin to top
      </label>
      <label>
        Text
        <textarea
          rows={13}
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
      </label>
      <div className="buttons flow">
        <div className="grow" />
        <button
          type="button"
          className="secondary"
          onClick={() => leaveDraft(dirty, close)}
        >
          Cancel
        </button>
        <button
          className="primary"
          disabled={(!title.trim() && !body.trim()) || s.user.role === "viewer"}
        >
          Create snippet
        </button>
      </div>
    </form>
  );
}
