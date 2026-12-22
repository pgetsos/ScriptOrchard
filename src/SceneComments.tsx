import { useState } from "react";
import { id, type Scene } from "../shared/model";
import { findScene } from "./sceneText";
import { writer, type Studio } from "./store";

/** Comments on a scene. A new one is about the selected text. */
export function SceneComments({
  s,
  scene,
  from,
  quote,
}: {
  s: Studio;
  scene: Scene;
  from: number;
  quote: string;
}) {
  const { update } = s;
  const viewer = s.user.role === "viewer";
  const [note, write] = useState("");
  return (
    <div className="annotations stack">
      <small>{quote || "Scene note"}</small>
      {!viewer && (
        <div className="flow">
          <input
            dir="auto"
            placeholder="Add a comment"
            value={note}
            onChange={(e) => write(e.target.value)}
          />
          <button
            disabled={!note.trim()}
            onClick={() => {
              update((p) =>
                (findScene(p, scene.id)!.comments ??= []).push({
                  id: id(),
                  // The server signs other people's comments itself.
                  author: s.user.role === "owner" ? writer() : s.user.name,
                  body: note,
                  from,
                  quote,
                  resolved: false,
                }),
              );
              write("");
            }}
          >
            Post
          </button>
        </div>
      )}
      {scene.comments?.map((n) => (
        <div key={n.id}>
          <small>
            {n.author} · {n.quote}
          </small>
          <p dir="auto">{n.body}</p>
          {!viewer && (
            <button
              onClick={() =>
                update(
                  (p) =>
                    (findScene(p, scene.id)!.comments!.find(
                      (c) => c.id === n.id,
                    )!.resolved = !n.resolved),
                )
              }
            >
              {n.resolved ? "Reopen" : "Resolve"}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
