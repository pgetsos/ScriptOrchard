import { useState } from "react";
import {
  CodeXml,
  MessageCircle,
  Plus,
  Ellipsis,
  Search,
  Pin,
  Files,
  X,
} from "lucide-react";
import { type Chat } from "../shared/model";
import { day } from "./dates";
import { type Studio } from "./store";

export const chatTitle = (c: Chat) =>
  c.title || c.messages[0]?.content.slice(0, 74) || "Empty thread";
const byPin = (a: { pinned: boolean }, b: { pinned: boolean }) =>
  Number(b.pinned) - Number(a.pinned);
/** The lists of snippets and conversations. */
export function Library({ s }: { s: Studio }) {
  const { page, p, open } = s;
  const [search, query] = useState("");
  const match = (...v: string[]) =>
    v.join(" ").toLowerCase().includes(search.trim().toLowerCase());
  const snippets = p.snippets.filter((e) => match(e.title, e.body)).sort(byPin);
  const chats = p.chats
    .filter((e) => match(chatTitle(e), ...e.messages.map((m) => m.content)))
    .sort(byPin);
  const isSnip = page === "Snippets";
  const selected = p.snippets.find((e) => e.id === s.note);
  return (
    <div className="scroll library">
      <div className="filters">
        <label>
          <Search />
          <input
            type="search"
            aria-label={"Search " + page.toLowerCase()}
            placeholder={"Search " + page.toLowerCase()}
            value={search}
            onChange={(e) => query(e.target.value)}
          />
        </label>
        <button
          className="primary"
          onClick={() => (isSnip ? open("Snippet") : s.assistant(""))}
        >
          <Plus />
          {isSnip ? "New snippet" : "New chat"}
        </button>
      </div>
      {isSnip ? (
        <div className="pairs">
          <section>
            {snippets.map((e) => (
              <div key={e.id} className="snippet">
                <button
                  className="result"
                  onClick={() => open("Snippet", e.id)}
                >
                  <strong>
                    {e.pinned && <Pin />}
                    {e.title || "Untitled snippet"}
                  </strong>
                  <small>{e.date && day(e.date)}</small>
                  <span>{e.body}</span>
                </button>
                <button title="Compare snippet" onClick={() => s.setNote(e.id)}>
                  <Files />
                </button>
              </div>
            ))}
          </section>
          {selected && (
            <section className="compare">
              <button title="Close comparison" onClick={() => s.setNote("")}>
                <X />
              </button>
              <h2>{selected.title}</h2>
              <p>{selected.body}</p>
            </section>
          )}
        </div>
      ) : (
        chats.map((c) => (
          <div className="snippet" key={c.id}>
            <button className="result" onClick={() => s.assistant(c.id)}>
              <strong>
                {c.pinned && <Pin />}
                {chatTitle(c)}
              </strong>
              <small>
                {day(c.date)} · {c.messages.length} messages
              </small>
              <span>{c.messages.at(-1)?.content}</span>
            </button>
            <button title="Edit chat" onClick={() => open("Chat", c.id)}>
              <Ellipsis />
            </button>
          </div>
        ))
      )}
      {!(isSnip ? snippets : chats).length &&
        (search.trim() ? (
          <div className="library-empty" role="status">
            <Search />
            <h2>No matches</h2>
            <p>Try a different search.</p>
            <button onClick={() => query("")}>Clear filters</button>
          </div>
        ) : (
          <div className="library-empty">
            {isSnip ? <CodeXml /> : <MessageCircle />}
            <h2>
              {isSnip ? "Keep an idea for later" : "Start a conversation"}
            </h2>
            <p>
              {isSnip
                ? "Save alternate dialogue, scene ideas or a passage you cut. You can compare a snippet with your draft while you write."
                : "Open a new chat to explore a scene or check your story for inconsistencies. Conversations you save will appear here."}
            </p>
          </div>
        ))}
    </div>
  );
}
