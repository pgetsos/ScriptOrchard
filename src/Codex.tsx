import { ownText } from "./direction";
import { offers } from "./pages";
import { useEffect, useMemo, useRef, useState, useEffectEvent } from "react";
import { mediaSrc, uploadMedia } from "./media";
import {
  ArrowLeft,
  BookOpen,
  Globe,
  LayoutGrid,
  List,
  MessagesSquare,
  Pencil,
  Plus,
  Replace,
  Search,
  Trash2,
} from "lucide-react";
import { id, type Entry, type Position, type Project } from "../shared/model";
import { api, book, type Studio } from "./store";
import { Virtual } from "./Virtual";
import { FilePicker, Menu, sceneLabel, notify } from "./ui";
import { EntryRelations } from "./Relations";
import { speakerMatches } from "./scenes";
import { discard } from "./Trash";
import { categoriesOf, categoryOrder } from "../shared/categories";
import { Categories, CategoryField } from "./Categories";
import { nameMatcher, namesKey } from "./names";
import { sameName } from "./entryNames";
import { everyWord } from "../shared/text";
import { RenameEverywhere } from "./FindReplace";
import { categoryName } from "./categoryNames";
import { compare } from "./dates";
import { number, plural, T, t } from "./i18n";

const split = (v: string) =>
  v
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
/** Scenes where each entry is cast or mentioned by name or alias. */
export function useAppearances(s: Studio) {
  // Names are matched with one shared matcher. While a name or alias is being
  // typed the scan waits for a pause; scene text and matches are cached by
  // body, so other edits only look up unchanged scenes.
  const names = namesKey(s.p.entries);
  const [settled, settle] = useState({ names, entries: s.p.entries });
  const refresh = useEffectEvent(() => settle({ names, entries: s.p.entries }));
  useEffect(() => {
    if (names === settled.names) return;
    const timer = setTimeout(() => refresh(), 350);
    return () => clearTimeout(timer);
  }, [names, settled.names]);
  const matcher = nameMatcher(settled.entries);
  const { entries } = s.p;
  return useMemo(() => {
    const map = new Map<string, Position[]>(entries.map((e) => [e.id, []]));
    for (const r of s.rows) {
      const { scene } = r;
      const hits = new Set([
        ...(scene.cast || []),
        ...matcher.find(everyWord(scene)),
        ...matcher.find(scene.summary),
      ]);
      for (const key of hits) map.get(key)?.push(r);
    }
    return map;
  }, [entries, s.rows, matcher]);
}
const lineMatches = (p: Project, e: Entry) =>
  (p.game?.lines || []).filter((l) => speakerMatches(l, e));

function Avatar({ e, size = 36 }: { e: Entry; size?: number }) {
  return e.portrait ? (
    <img
      className="avatar"
      src={mediaSrc(e.portrait)}
      alt=""
      style={{ width: size, height: size }}
    />
  ) : (
    <span
      className="avatar initial"
      aria-hidden="true"
      style={{ width: size, height: size, fontSize: size * 0.42 }}
    >
      {Array.from(e.title.trim())[0]?.toUpperCase() || "?"}
    </span>
  );
}

function EntryCard({
  e,
  grid,
  scenes: n,
  current,
  open,
}: {
  e: Entry;
  grid: boolean;
  scenes: number;
  current: boolean;
  open: (id: string) => void;
}) {
  return (
    <button
      className="entry-card"
      aria-current={current || undefined}
      onClick={() => open(e.id)}
    >
      <Avatar e={e} size={grid ? 96 : 38} />
      <span className="entry-name">
        <strong>
          {e.title || t("Untitled entry")}
          {e.always && (
            <Globe aria-label={t("Always in AI context")} className="always" />
          )}
        </strong>
        <small>
          {[categoryName(e.category), ...e.aliases].filter(Boolean).join(" · ")}
        </small>
      </span>
      {n ? (
        <small
          className="mentions"
          title={plural(n, {
            one: "Appears in {n} scene",
            other: "Appears in {n} scenes",
          })}
        >
          <T
            text={{ one: "{n}<1> scene</1>", other: "{n}<1> scenes</1>" }}
            n={n}
            parts={{ 1: <span className="sr-only" /> }}
          />
        </small>
      ) : (
        <small className="unmentioned">{t("Not mentioned")}</small>
      )}
    </button>
  );
}

// i18n
const sorts = ["Name", "Category", "Recently edited", "Most mentioned"];

export function CodexPage({ s }: { s: Studio }) {
  const { p } = s;
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const sort = s.view("Codex:sort", "Name");
  const layout = s.view("Codex:layout", "List");
  const seen = useAppearances(s);
  const order = categoryOrder(p);
  // Until the writer sets up categories, only the ones in use are listed.
  const cats = p.categories
    ? categoriesOf(p).map((c) => c.title)
    : [...new Set(p.entries.map((e) => e.category))].sort(order);
  const q = query.trim().toLowerCase();
  const list = p.entries
    .filter(
      (e) =>
        (!category || e.category === category) &&
        [
          e.title,
          e.category,
          categoryName(e.category),
          e.body,
          ...e.tags,
          ...e.aliases,
        ]
          .join(" ")
          .toLowerCase()
          .includes(q),
    )
    .sort((a, b) =>
      sort === "Recently edited"
        ? (b.edited || "").localeCompare(a.edited || "") ||
          compare(a.title, b.title)
        : sort === "Most mentioned"
          ? (seen.get(b.id)?.length || 0) - (seen.get(a.id)?.length || 0) ||
            compare(a.title, b.title)
          : sort === "Category"
            ? order(a.category, b.category) || compare(a.title, b.title)
            : compare(a.title, b.title),
    );
  const selected = s.entry;
  const current = p.entries.find((e) => e.id === selected);
  const detail =
    ["new", "templates", "categories"].includes(selected) || !!current;
  const viewer = s.user.role === "viewer";
  return (
    <div className="codex" data-detail={detail || undefined}>
      <section className="codex-list" aria-label={t("Codex entries")}>
        <div className="codex-tools">
          <label className="search-field">
            <Search aria-hidden="true" />
            <input
              type="search"
              aria-label={t("Search codex")}
              placeholder={t("Search names, aliases, tags…")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          {!viewer && (
            <button className="primary" onClick={() => s.setEntry("new")}>
              <Plus />
              {t("New entry")}
            </button>
          )}
        </div>
        <div
          className="chips"
          role="group"
          aria-label={t("Filter by category")}
        >
          <button aria-pressed={!category} onClick={() => setCategory("")}>
            {t("All", {}, "categories")}{" "}
            <small>{number(p.entries.length)}</small>
          </button>
          {cats.map((c) => (
            <button
              key={c}
              aria-pressed={category === c}
              onClick={() => setCategory(category === c ? "" : c)}
            >
              {categoryName(c)}{" "}
              <small>
                {number(p.entries.filter((e) => e.category === c).length)}
              </small>
            </button>
          ))}
          {!viewer && (
            <button
              className="chip-action"
              aria-pressed={selected === "categories"}
              onClick={() =>
                s.setEntry(selected === "categories" ? "" : "categories")
              }
            >
              <Pencil aria-hidden="true" /> {t("Edit categories")}
            </button>
          )}
        </div>
        <div className="flow codex-view">
          <label className="inline-label">
            {t("Sort")}
            <select
              value={sort}
              onChange={(e) => s.setView("Codex:sort", e.target.value)}
            >
              {sorts.map((x) => (
                <option key={x} value={x}>
                  {t(x)}
                </option>
              ))}
            </select>
          </label>
          <div className="grow" />
          <button
            className="icon"
            aria-label={t("List view")}
            title={t("List view")}
            aria-pressed={layout === "List"}
            onClick={() => s.setView("Codex:layout", "List")}
          >
            <List />
          </button>
          <button
            className="icon"
            aria-label={t("Portrait grid")}
            title={t("Portrait grid")}
            aria-pressed={layout === "Grid"}
            onClick={() => s.setView("Codex:layout", "Grid")}
          >
            <LayoutGrid />
          </button>
          {offers(s, "Codex", "templates") && (
            <button
              className="secondary"
              aria-pressed={selected === "templates"}
              onClick={() =>
                s.setEntry(selected === "templates" ? "" : "templates")
              }
            >
              {t("Templates")}
            </button>
          )}
        </div>
        {!p.entries.length && !q && !category ? (
          <div className="library-empty">
            <BookOpen />
            <h2>{t("Start your story bible")}</h2>
            <p>
              {t(
                "Add a character, location or piece of lore. Mention a name in a scene to link it to the entry.",
              )}
            </p>
          </div>
        ) : !list.length ? (
          <div className="library-empty" role="status">
            <Search />
            <h2>{t("No matches")}</h2>
            <p>{t("Try a different search or category.")}</p>
            <button
              onClick={() => {
                setQuery("");
                setCategory("");
              }}
            >
              {t("Clear filters")}
            </button>
          </div>
        ) : (
          <Virtual
            key={layout}
            className={"entries " + layout.toLowerCase()}
            items={list}
            itemKey={(e) => e.id}
            // The grid has several in a row, so its cards are only skipped
            // while they are painted.
            whole={layout === "Grid" ? Infinity : undefined}
            estimate={54}
            gap={layout === "Grid" ? undefined : 2}
            label={t("Entries")}
          >
            {(e) => (
              <EntryCard
                e={e}
                grid={layout === "Grid"}
                scenes={seen.get(e.id)?.length || 0}
                current={e.id === selected}
                open={s.setEntry}
              />
            )}
          </Virtual>
        )}
      </section>
      <section className="codex-detail" aria-label={t("Entry details")}>
        {detail && (
          <button className="codex-back" onClick={() => s.setEntry("")}>
            <ArrowLeft /> {t("All entries")}
          </button>
        )}
        {selected === "templates" ? (
          <Templates s={s} />
        ) : selected === "categories" ? (
          <Categories s={s} />
        ) : selected === "new" ? (
          <NewEntry s={s} dirty={s.entryDirty} done={s.setEntry} />
        ) : current ? (
          <CodexEditor key={current.id} s={s} entry={current.id} />
        ) : p.entries.length ? (
          <div className="library-empty codex-placeholder">
            <BookOpen />
            <h2>{t("Choose an entry")}</h2>
            <p>
              {t(
                "Pick a character, place or piece of lore to see its description, relationships and every scene it appears in.",
              )}
            </p>
          </div>
        ) : null}
      </section>
    </div>
  );
}

/** Says that a name is taken. Two entries may share one, so it only informs. */
function NameTaken({
  s,
  title,
  except,
  id,
}: {
  s: Studio;
  title: string;
  except?: string;
  id: string;
}) {
  const same = sameName(s.p.entries, title, except);
  return (
    <small className="name-taken" id={id} role="status">
      {same && (
        <>
          {t(
            same.alias
              ? "“{name}” is also an alias of “{entry}” in {category}. Mentions in your scenes link to both."
              : "There is already an entry named “{entry}” in {category}. Mentions in your scenes link to both.",
            {
              name: title.trim(),
              entry: same.entry.title,
              category: categoryName(same.entry.category),
            },
          )}{" "}
          <button
            type="button"
            className="link-entry"
            onClick={() => s.showEntry(same.entry.id)}
          >
            {t("Open that entry")}
          </button>
        </>
      )}
    </small>
  );
}

/** Create flow: a name is required, everything else can come later. */
export function NewEntry({
  s,
  done,
  dirty,
}: {
  s: Studio;
  done: (key: string) => void;
  dirty: { current: boolean };
}) {
  const [title, setTitle] = useState("");
  const [first] = useState(() => categoriesOf(s.p)[0]?.title ?? "Other");
  const [category, setCategory] = useState(first);
  const [template, setTemplate] = useState("");
  const [body, setBody] = useState("");
  const [aliases, setAliases] = useState("");
  const viewer = s.user.role === "viewer";
  useEffect(() => {
    dirty.current = !!(
      title.trim() ||
      body.trim() ||
      aliases.trim() ||
      template ||
      category !== first
    );
    return () => {
      dirty.current = false;
    };
  }, [dirty, title, body, aliases, template, category, first]);
  return (
    <form
      className="stack new-entry"
      onSubmit={(e) => {
        e.preventDefault();
        const name = title.trim();
        if (!name || viewer) return;
        const filled = s.p.templates?.find((x) => x.id === template);
        const key = id();
        s.update((p) =>
          p.entries.push({
            id: key,
            title: name,
            category: category.trim() || "Other",
            tags: [],
            aliases: split(aliases),
            body: body || filled?.body || "",
            always: false,
            manual: false,
            edited: new Date().toISOString(),
            ...(filled && split(filled.fields).length
              ? {
                  fields: split(filled.fields).map((n) => ({
                    id: id(),
                    name: n,
                    value: "",
                  })),
                }
              : {}),
          }),
        );
        dirty.current = false;
        notify(t("Created {name}", { name }));
        done(key);
      }}
    >
      <h2>{t("New Codex entry")}</h2>
      <label>
        {t("Name")}
        <input
          autoFocus
          required
          {...ownText(s.p)}
          value={title}
          aria-describedby="name-taken"
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <NameTaken s={s} title={title} id="name-taken" />
      <div className="twins">
        <CategoryField p={s.p} value={category} change={setCategory} />
        {!!s.p.templates?.length && (
          <label>
            {t("Entry template")}
            <select
              value={template}
              onChange={(e) => {
                setTemplate(e.target.value);
                const next = s.p.templates?.find(
                  (x) => x.id === e.target.value,
                );
                if (next) {
                  setCategory(next.category);
                  if (!body.trim()) setBody(next.body);
                }
              }}
            >
              <option value="">{t("Blank entry")}</option>
              {s.p.templates.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.title || t("Untitled template")}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <label>
        {t("Aliases, comma separated")}
        <input
          placeholder={t(
            "Nicknames, titles or other spellings your scenes use",
          )}
          {...ownText(s.p)}
          value={aliases}
          onChange={(e) => setAliases(e.target.value)}
        />
      </label>
      <label>
        {t("Description")}
        <textarea
          rows={6}
          {...ownText(s.p)}
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
      </label>
      <div className="buttons flow">
        <div className="grow" />
        <button className="primary" disabled={!title.trim() || viewer}>
          {t("Create entry")}
        </button>
      </div>
    </form>
  );
}

async function portraitFrom(file: File) {
  if (
    file.size > 64 * 1024 * 1024 ||
    !/^image\/(jpeg|png|webp)$/.test(file.type)
  )
    throw Error();
  const image = await createImageBitmap(file);
  const canvas = document.createElement("canvas"),
    ratio = Math.min(1, 220 / Math.max(image.width, image.height));
  canvas.width = Math.max(1, image.width * ratio);
  canvas.height = Math.max(1, image.height * ratio);
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  // Browsers without WebP encoding (older Safari) produce PNG instead.
  const small = await new Promise<Blob | null>((done) =>
    canvas.toBlob(done, "image/webp", 0.82),
  );
  if (!small || small.size > 330000) throw Error();
  const media = await api(
    "media?title=" + encodeURIComponent(file.name),
    "POST",
    file,
  );
  const portrait = await uploadMedia(small, "Portrait of " + file.name);
  return { portrait, imageId: media.id as string };
}

/** Comma-separated list field that keeps the text while you type. */
function ListField({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: string[];
  onChange: (v: string[]) => void;
  disabled?: boolean;
}) {
  const [text, setText] = useState(value.join(", "));
  const follow = useEffectEvent(() => {
    if (JSON.stringify(split(text)) !== JSON.stringify(value))
      setText(value.join(", "));
  });
  const items = value.join("\u0000");
  useEffect(() => follow(), [items]);
  return (
    <label>
      {label}
      <input
        value={text}
        disabled={disabled}
        onChange={(e) => {
          setText(e.target.value);
          onChange(split(e.target.value));
        }}
      />
    </label>
  );
}

// i18n
const tabs = [
  "Overview",
  "Relationships",
  "Appearances",
  "Arc",
  "AI & sharing",
];
/** The Codex entry editor. Every change saves as you type. */
export function CodexEditor({
  s,
  entry: key,
  compact,
}: {
  s: Studio;
  entry: string;
  compact?: boolean;
}) {
  const e = s.p.entries.find((x) => x.id === key);
  const tab = s.view("Codex:tab", "Overview");
  const setTab = (name: string) => s.setView("Codex:tab", name);
  const [error, fail] = useState("");
  const seen = useAppearances(s).get(key) || [];
  const [dialogueQuery, findDialogue] = useState("");
  const [renaming, setRenaming] = useState(false);
  const viewer = s.user.role === "viewer";
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  if (!e)
    return (
      <p className="empty-state">
        {t("This entry was removed. Choose another one.")}
      </p>
    );
  const change = (fn: (x: Entry) => void) =>
    s.update((p) => {
      const x = p.entries.find((y) => y.id === key);
      if (!x) return;
      fn(x);
      x.edited = new Date().toISOString();
    });
  const lines = s.gameTools ? lineMatches(s.p, e) : [];
  const pins = (s.p.maps || []).filter((m) =>
    m.pins.some((x) => x.place === key),
  );
  const fields = e.fields || [],
    progression = e.progression || [],
    knowledge = e.knowledge || [];
  const sceneOptions = s.rows.map((r) => (
    <option key={r.scene.id} value={r.scene.id}>
      {sceneLabel(r)}
    </option>
  ));
  return (
    <article
      className="codex-editor"
      aria-label={t("Codex entry {name}", { name: e.title })}
    >
      <div className="entry-head">
        <Avatar e={e} size={64} />
        <div className="entry-title">
          <label>
            <span className="sr-only">{t("Name")}</span>
            <input
              className="entry-name-input"
              aria-label={t("Name")}
              {...ownText(s.p)}
              value={e.title}
              disabled={viewer}
              aria-describedby="name-shared"
              onChange={(ev) => change((x) => (x.title = ev.target.value))}
            />
          </label>
          <NameTaken s={s} title={e.title} except={key} id="name-shared" />
          <CategoryField
            className="inline-label"
            p={s.p}
            value={e.category}
            disabled={viewer}
            change={(category) => change((x) => (x.category = category))}
          />
        </div>
        <Menu label={t("More entry actions")}>
          {(close) => (
            <>
              {lines.length > 0 && (
                <button
                  role="menuitem"
                  onClick={() => {
                    close();
                    s.showLine(lines[0].id, e.title);
                  }}
                >
                  <MessagesSquare /> {t("Show dialogue lines")}
                </button>
              )}
              <button
                role="menuitem"
                disabled={viewer || !e.title.trim()}
                onClick={() => {
                  close();
                  setRenaming(true);
                }}
              >
                <Replace /> {t("Rename everywhere…")}
              </button>
              <button
                role="menuitem"
                className="danger"
                disabled={viewer}
                onClick={() => {
                  close();
                  if (s.entry === key) s.setEntry("");
                  if (s.modal === "Codex entry") s.show("");
                  s.undoable(
                    t("{name} moved to trash", { name: e.title || t("Entry") }),
                    (p) => discard(p, key),
                  );
                }}
              >
                <Trash2 /> {t("Delete entry")}
              </button>
            </>
          )}
        </Menu>
        {renaming && (
          <RenameEverywhere s={s} entry={e} close={() => setRenaming(false)} />
        )}
      </div>
      <div
        className="entry-tabs"
        role="tablist"
        aria-label={t("Entry sections")}
        onKeyDown={(ev) => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(ev.key))
            return;
          ev.preventDefault();
          const i = tabs.indexOf(tab);
          const next =
            ev.key === "Home"
              ? 0
              : ev.key === "End"
                ? tabs.length - 1
                : (i + (ev.key === "ArrowRight" ? 1 : -1) + tabs.length) %
                  tabs.length;
          setTab(tabs[next]);
          tabRefs.current[next]?.focus();
        }}
      >
        {tabs.map((name, i) => (
          <button
            key={name}
            ref={(el) => {
              tabRefs.current[i] = el;
            }}
            role="tab"
            id={"entry-tab-" + i}
            aria-selected={tab === name}
            aria-controls="entry-panel"
            tabIndex={tab === name ? 0 : -1}
            onClick={() => setTab(name)}
          >
            {t(name)}
            {name === "Appearances" && <small> {number(seen.length)}</small>}
          </button>
        ))}
      </div>
      <div
        className="entry-panel stack"
        role="tabpanel"
        id="entry-panel"
        aria-labelledby={"entry-tab-" + tabs.indexOf(tab)}
      >
        {/* The name on the page is a field, which screen readers don't list. */}
        <h2 className="sr-only">{e.title || t("Untitled entry")}</h2>
        {tab === "Overview" && (
          <>
            <label>
              {t("Description")}
              <textarea
                rows={compact ? 7 : 10}
                {...ownText(s.p)}
                value={e.body}
                disabled={viewer}
                onChange={(ev) => change((x) => (x.body = ev.target.value))}
              />
            </label>
            <div className="twins">
              <ListField
                label={t("Aliases, comma separated")}
                value={e.aliases}
                disabled={viewer}
                onChange={(v) => change((x) => (x.aliases = v))}
              />
              <ListField
                label={t("Tags, comma separated")}
                value={e.tags}
                disabled={viewer}
                onChange={(v) => change((x) => (x.tags = v))}
              />
            </div>
            <h3>{t("Portrait")}</h3>
            <div
              className="portrait-row"
              onDragOver={(ev) => ev.preventDefault()}
              onDrop={async (ev) => {
                ev.preventDefault();
                const file = ev.dataTransfer.files[0];
                if (!file || viewer) return;
                try {
                  const result = await portraitFrom(file);
                  change((x) => Object.assign(x, result));
                  fail("");
                } catch {
                  fail(
                    t(
                      "Check your connection and choose a JPEG, PNG or WebP up to 64 MiB.",
                    ),
                  );
                }
              }}
            >
              {e.portrait && (
                <img
                  className="portrait"
                  src={mediaSrc(e.portrait)}
                  alt={t("Portrait of {name}", { name: e.title })}
                />
              )}
              <div className="stack">
                <FilePicker
                  label={
                    e.portrait ? t("Replace portrait") : t("Choose a portrait")
                  }
                  accept="image/jpeg,image/png,image/webp"
                  disabled={viewer}
                  onFile={async (file) => {
                    try {
                      const result = await portraitFrom(file);
                      change((x) => Object.assign(x, result));
                      fail("");
                    } catch {
                      fail(
                        t(
                          "Check your connection and choose a JPEG, PNG or WebP up to 64 MiB.",
                        ),
                      );
                    }
                  }}
                />
                <small>{t("Or drop an image here.")}</small>
                {e.portrait && e.imageId && (
                  <a
                    href={
                      "/api/media/" +
                      e.imageId +
                      "?book=" +
                      encodeURIComponent(book)
                    }
                    target="_blank"
                    rel="noopener"
                  >
                    {t("View original")}
                  </a>
                )}
                {e.portrait && (
                  <button
                    className="danger"
                    disabled={viewer}
                    onClick={() =>
                      s.undoable(t("Portrait removed"), (p) => {
                        const x = p.entries.find((y) => y.id === key);
                        if (x) {
                          delete x.portrait;
                          delete x.imageId;
                        }
                      })
                    }
                  >
                    {t("Remove portrait")}
                  </button>
                )}
              </div>
            </div>
            {error && <small role="alert">{error}</small>}
            <h3>{t("Custom fields")}</h3>
            {fields.map((f) => (
              <div className="field-row" key={f.id}>
                <input
                  aria-label={t("Field name")}
                  placeholder={t("Field name, e.g. Age")}
                  value={f.name}
                  disabled={viewer}
                  onChange={(ev) =>
                    change((x) => {
                      const y = x.fields?.find((z) => z.id === f.id);
                      if (y) y.name = ev.target.value;
                    })
                  }
                />
                <input
                  aria-label={
                    f.name
                      ? t("{name} value", { name: f.name })
                      : t("Field value")
                  }
                  placeholder={t("Field value")}
                  {...ownText(s.p)}
                  value={f.value}
                  disabled={viewer}
                  onChange={(ev) =>
                    change((x) => {
                      const y = x.fields?.find((z) => z.id === f.id);
                      if (y) y.value = ev.target.value;
                    })
                  }
                />
                <button
                  className="icon danger"
                  aria-label={
                    f.name
                      ? t("Remove field {name}", { name: f.name })
                      : t("Remove field")
                  }
                  title={t("Remove field")}
                  disabled={viewer}
                  onClick={() =>
                    s.undoable(t("Field removed"), (p) => {
                      const x = p.entries.find((y) => y.id === key);
                      if (x) x.fields = x.fields?.filter((z) => z.id !== f.id);
                    })
                  }
                >
                  <Trash2 />
                </button>
              </div>
            ))}
            <button
              className="secondary self-start"
              disabled={viewer}
              onClick={() =>
                change((x) =>
                  (x.fields ??= []).push({ id: id(), name: "", value: "" }),
                )
              }
            >
              <Plus /> {t("Add field")}
            </button>
          </>
        )}
        {tab === "Relationships" && <EntryRelations s={s} entry={key} />}
        {tab === "Appearances" && (
          <>
            <h3>{t("Scenes")}</h3>
            {seen.length ? (
              <ul className="appearances">
                {seen.map((r) => (
                  <li key={r.scene.id}>
                    <button
                      onClick={() => {
                        if (s.modal) s.show("");
                        s.go(r.scene.id);
                      }}
                    >
                      {sceneLabel(r)}
                    </button>
                    {r.scene.summary && <small>{r.scene.summary}</small>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="empty-state">
                {e.title
                  ? t(
                      "Not mentioned in any scene yet. Type @ in the manuscript to insert {name}, or add an alias that your scenes already use.",
                      { name: e.title },
                    )
                  : t(
                      "Not mentioned in any scene yet. Type @ in the manuscript to insert this entry, or add an alias that your scenes already use.",
                    )}
              </p>
            )}
            {s.gameTools && <h3>{t("Dialogue")}</h3>}
            {e.voice && (
              <p className="preserve">
                <strong>{t("Voice profile")}</strong> · {e.voice}
              </p>
            )}
            {s.gameTools &&
              (lines.length ? (
                <div className="flow">
                  <span>
                    {plural(lines.length, {
                      one: "Speaks in {n} dialogue line.",
                      other: "Speaks in {n} dialogue lines.",
                    })}
                  </span>
                  <button
                    className="secondary"
                    onClick={() => s.showLine(lines[0].id, e.title)}
                  >
                    <MessagesSquare /> {t("Open in Game")}
                  </button>
                </div>
              ) : (
                <small>
                  {t("No dialogue lines use this entry as the speaker.")}
                </small>
              ))}
            {!!lines.length && (
              <>
                <input
                  type="search"
                  aria-label={t("Search character dialogue")}
                  placeholder={t("Search dialogue, emotion or direction")}
                  value={dialogueQuery}
                  onChange={(ev) => findDialogue(ev.target.value)}
                />
                <ul className="appearances">
                  {lines
                    .filter((l) =>
                      [l.text, l.emotion, l.direction, l.cue]
                        .join(" ")
                        .toLowerCase()
                        .includes(dialogueQuery.toLowerCase().trim()),
                    )
                    .map((l) => {
                      const row = s.rows.find((r) => r.scene.id === l.scene);
                      return (
                        <li key={l.id}>
                          <button onClick={() => s.showLine(l.id)}>
                            {l.text || t("Visual beat")}
                          </button>
                          <small>
                            {[
                              row ? sceneLabel(row) : t("Missing scene"),
                              l.emotion,
                              l.direction,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </small>
                        </li>
                      );
                    })}
                </ul>
              </>
            )}
            {pins.length > 0 && (
              <>
                <h3>{t("Maps")}</h3>
                <div className="flow">
                  {pins.map((m) => (
                    <button
                      key={m.id}
                      className="secondary"
                      onClick={() => {
                        s.show("");
                        s.setView("Maps", m.id);
                        s.jump("World", "Maps");
                      }}
                    >
                      {m.title
                        ? t("Pinned on {map}", { map: m.title })
                        : t("Pinned on a map")}
                    </button>
                  ))}
                </div>
              </>
            )}
          </>
        )}
        {tab === "Arc" && (
          <>
            <label>
              {t("Voice profile")}
              <textarea
                rows={3}
                placeholder={t(
                  "Vocabulary, cadence, favourite expressions, jokes to avoid…",
                )}
                {...ownText(s.p)}
                value={e.voice || ""}
                disabled={viewer}
                onChange={(ev) => change((x) => (x.voice = ev.target.value))}
              />
            </label>
            <h3>{t("Turning points")}</h3>
            <small>
              {t(
                "How this character changes. Each turning point enters AI context from its scene onwards.",
              )}
            </small>
            {progression.map((r) => (
              <div className="arc-row" key={r.id}>
                <select
                  aria-label={t("From scene")}
                  value={r.scene}
                  disabled={viewer}
                  onChange={(ev) =>
                    change((x) => {
                      const y = x.progression?.find((z) => z.id === r.id);
                      if (y) y.scene = ev.target.value;
                    })
                  }
                >
                  {sceneOptions}
                </select>
                <textarea
                  aria-label={t("What changes here?")}
                  placeholder={t("What changes here?")}
                  rows={2}
                  {...ownText(s.p)}
                  value={r.body}
                  disabled={viewer}
                  onChange={(ev) =>
                    change((x) => {
                      const y = x.progression?.find((z) => z.id === r.id);
                      if (y) y.body = ev.target.value;
                    })
                  }
                />
                <button
                  className="icon danger"
                  aria-label={t("Remove turning point")}
                  title={t("Remove turning point")}
                  disabled={viewer}
                  onClick={() =>
                    s.undoable(t("Turning point removed"), (p) => {
                      const x = p.entries.find((y) => y.id === key);
                      if (x)
                        x.progression = x.progression?.filter(
                          (z) => z.id !== r.id,
                        );
                    })
                  }
                >
                  <Trash2 />
                </button>
              </div>
            ))}
            <button
              className="secondary self-start"
              disabled={viewer}
              onClick={() =>
                change((x) =>
                  (x.progression ??= []).push({
                    id: id(),
                    body: "",
                    scene: s.row.scene.id,
                  }),
                )
              }
            >
              <Plus /> {t("Add turning point")}
            </button>
            <h3>{t("What they know")}</h3>
            <small>
              {t(
                "Facts this character learns, and the scene they learn them in.",
              )}
            </small>
            {knowledge.map((f) => (
              <div className="arc-row" key={f.id}>
                <select
                  aria-label={t("Learned in")}
                  value={f.scene}
                  disabled={viewer}
                  onChange={(ev) =>
                    change((x) => {
                      const y = x.knowledge?.find((z) => z.id === f.id);
                      if (y) y.scene = ev.target.value;
                    })
                  }
                >
                  {sceneOptions}
                </select>
                <textarea
                  aria-label={t("Fact learned here")}
                  placeholder={t("Fact learned here")}
                  rows={2}
                  {...ownText(s.p)}
                  value={f.body}
                  disabled={viewer}
                  onChange={(ev) =>
                    change((x) => {
                      const y = x.knowledge?.find((z) => z.id === f.id);
                      if (y) y.body = ev.target.value;
                    })
                  }
                />
                <button
                  className="icon danger"
                  aria-label={t("Remove fact")}
                  title={t("Remove fact")}
                  disabled={viewer}
                  onClick={() =>
                    s.undoable(t("Fact removed"), (p) => {
                      const x = p.entries.find((y) => y.id === key);
                      if (x)
                        x.knowledge = x.knowledge?.filter((z) => z.id !== f.id);
                    })
                  }
                >
                  <Trash2 />
                </button>
              </div>
            ))}
            <button
              className="secondary self-start"
              disabled={viewer}
              onClick={() =>
                change((x) =>
                  (x.knowledge ??= []).push({
                    id: id(),
                    scene: s.row.scene.id,
                    body: "",
                  }),
                )
              }
            >
              <Plus /> {t("Add learned fact")}
            </button>
          </>
        )}
        {tab === "AI & sharing" && (
          <>
            <label className="inline-check">
              <input
                type="checkbox"
                checked={e.always}
                disabled={viewer}
                onChange={(ev) => change((x) => (x.always = ev.target.checked))}
              />
              {t("Always include in AI context")}
            </label>
            <small>
              {t(
                "Use for core characters and rules the assistant should never forget.",
              )}
            </small>
            <label className="inline-check">
              <input
                type="checkbox"
                checked={e.manual}
                disabled={viewer}
                onChange={(ev) => change((x) => (x.manual = ev.target.checked))}
              />
              {t("Skip automatic matching for AI")}
            </label>
            <small>
              {t(
                "The entry is only sent when you add it to a request yourself.",
              )}
            </small>
            <label className="inline-check">
              <input
                type="checkbox"
                checked={!!e.shared}
                disabled={viewer}
                onChange={(ev) => change((x) => (x.shared = ev.target.checked))}
              />
              {t("Share this entry across the universe")}
            </label>
            <small>
              {t(
                "Edits and deletions reach every linked project. Turning points and knowledge stay in the project they were written in. When sharing ends, a project that has some keeps a private copy of the entry.",
              )}
            </small>
          </>
        )}
      </div>
      {compact ? (
        <div className="buttons flow">
          <small className="autosave-note">
            {t("Changes save automatically")}
          </small>
          <div className="grow" />
          <button className="secondary" onClick={() => s.showEntry(key)}>
            <BookOpen /> {t("Open in Codex")}
          </button>
          <button className="primary" onClick={() => s.show("")}>
            {t("Done")}
          </button>
        </div>
      ) : (
        <p className="autosave-note">{t("Changes save automatically.")}</p>
      )}
    </article>
  );
}

/** Entry templates, moved here from World. */
export function Templates({ s }: { s: Studio }) {
  const viewer = s.user.role === "viewer";
  const list = s.p.templates || [];
  return (
    <section className="stack templates">
      <h2>{t("Entry templates")}</h2>
      <p className="hint-text">
        {t(
          "A template pre-fills the category, description and custom fields of a new entry, for example a “Captain” with Ship, Rank and Crew fields.",
        )}
      </p>
      {list.map((template) => (
        <div key={template.id} className="panel stack">
          {(["title", "category", "fields", "body"] as const).map((k) =>
            k === "category" ? (
              <CategoryField
                key={k}
                p={s.p}
                value={template[k]}
                disabled={viewer}
                change={(category) =>
                  s.update((p) => {
                    p.templates!.find((x) => x.id === template.id)!.category =
                      category;
                  })
                }
              />
            ) : (
              <label key={k}>
                {
                  {
                    title: t("Template name"),
                    fields: t("Field names, separated by commas"),
                    body: t("Starting description"),
                  }[k]
                }
                {k === "body" ? (
                  <textarea
                    rows={4}
                    value={template[k]}
                    disabled={viewer}
                    onChange={(e) =>
                      s.update(
                        (p) =>
                          (p.templates!.find((x) => x.id === template.id)![k] =
                            e.target.value),
                      )
                    }
                  />
                ) : (
                  <input
                    value={template[k]}
                    disabled={viewer}
                    onChange={(e) =>
                      s.update(
                        (p) =>
                          (p.templates!.find((x) => x.id === template.id)![k] =
                            e.target.value),
                      )
                    }
                  />
                )}
              </label>
            ),
          )}
          <button
            className="danger self-start"
            disabled={viewer}
            onClick={() =>
              s.undoable(t("Template deleted"), (p) => {
                p.templates = p.templates?.filter((x) => x.id !== template.id);
              })
            }
          >
            <Trash2 /> {t("Delete template")}
          </button>
        </div>
      ))}
      <button
        className="secondary self-start"
        disabled={viewer}
        onClick={() =>
          s.update((p) =>
            (p.templates ??= []).push({
              id: id(),
              title: "",
              category: categoriesOf(p)[0]?.title ?? "Other",
              fields: "",
              body: "",
            }),
          )
        }
      >
        <Plus /> {t("New template")}
      </button>
    </section>
  );
}
