// What S3 and WebDAV storage have in common.
import { DOMParser, type Element } from "@xmldom/xmldom";
import type { Answer } from "./outbound.ts";

/** A place for backup files, reached over the network. */
export type Storage = {
  /** Stores a file. It gets its name only when all of it has arrived. */
  put(name: string, file: string, signal: AbortSignal): Promise<void>;
  /** The files there, with their sizes. */
  list(signal: AbortSignal): Promise<Map<string, number>>;
  remove(name: string, signal: AbortSignal): Promise<void>;
};
/** A refusal by the storage, in words for the owner. Never holds a secret. */
export class RemoteError extends Error {
  /** Trying the same again can help. */
  again: boolean;
  constructor(message: string, again = false) {
    super(message);
    this.again = again;
  }
}
export const good = ({ status }: Answer) => status >= 200 && status < 300;

/** Reads an XML answer. Entities and document types have no use here. */
export function readXml({ body }: Answer): Element | undefined {
  const text = body.toString("utf8");
  if (/<!(?:DOCTYPE|ENTITY)/i.test(text)) return;
  try {
    return (
      new DOMParser({ onError: () => {} }).parseFromString(text, "text/xml")
        .documentElement ?? undefined
    );
  } catch {
    return;
  }
}
export const elements = (from: Element, name: string) =>
  [...from.getElementsByTagNameNS("*", name)] as Element[];
export const textOf = (from: Element, name: string) =>
  elements(from, name)[0]?.textContent?.trim() ?? "";
