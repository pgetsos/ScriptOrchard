import type { ClipboardEvent as CopyEvent } from "react";
import { clipboardHTML, replyHTML } from "./markdown";

/** Copies selected parts of a reply with the formatting around them. */
export function copySelection(event: CopyEvent<HTMLDivElement>) {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return;
  const range = selection.getRangeAt(0);
  const body = event.currentTarget;
  if (!body.contains(range.commonAncestorContainer)) return;

  // A range inside a single styled run omits its surrounding markup.
  const root = document.createElement("div");
  let fragment: Node = range.cloneContents();
  let parent = range.commonAncestorContainer;
  if (parent.nodeType === Node.TEXT_NODE) parent = parent.parentNode!;
  while (parent !== body) {
    const wrapper = parent.cloneNode(false);
    wrapper.appendChild(fragment);
    fragment = wrapper;
    parent = parent.parentNode!;
  }
  root.appendChild(fragment);
  event.clipboardData.setData("text/html", clipboardHTML(root));
  event.clipboardData.setData("text/plain", selection.toString());
  event.preventDefault();
}

// Serve rich text to the editor and Markdown to plain-text destinations.
export async function copyReply(text: string) {
  const html = replyHTML(text, true);
  if (navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([text], { type: "text/plain" }),
        }),
      ]);
      return;
    } catch {
      // Some browsers expose the API but disallow rich clipboard writes.
    }
  }
  // HTTP workspaces can still copy using the browser's synchronous copy event.
  let copied = false;
  function onCopy(event: ClipboardEvent) {
    if (!event.clipboardData) return;
    event.preventDefault();
    event.clipboardData.setData("text/html", html);
    event.clipboardData.setData("text/plain", text);
    copied = true;
  }
  document.addEventListener("copy", onCopy, true);
  try {
    if (!document.execCommand("copy") || !copied)
      throw Error("Copy unavailable");
  } finally {
    document.removeEventListener("copy", onCopy, true);
  }
}
