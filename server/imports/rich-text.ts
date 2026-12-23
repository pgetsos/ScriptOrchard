import type { HeadingChoice, Reading } from "../../shared/imports.ts";
import { blank } from "../../shared/model.ts";
import { rolesOf, sortBook } from "./book.ts";
import { complete, findings, finisher } from "./markdown.ts";
import { readRtf } from "./rtf.ts";

/** Reads a manuscript in Rich Text Format, as Word, Pages and others save it. */
export function readRichText(file: Buffer, wanted?: HeadingChoice): Reading {
  const found = findings(),
    parts = readRtf(file, found, { titles: true });
  const { roles, headings } = rolesOf(parts, wanted);
  const p = blank();
  sortBook(p, parts, { roles, breaks: true, finish: finisher(found) });
  return {
    ...complete(p, found, found.notes.unused()),
    ...(headings ? { headings } : {}),
  };
}
