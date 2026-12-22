import type { z } from "zod";
import { itemType, stored } from "../shared/schema.ts";

/** One text, number or other value a project can hold. */
export type Leaf = {
  /** Its path, without list positions. "*" is any name in a record. */
  path: string;
  type: string;
  optional: boolean;
  /** A pattern, a fixed list of values or a check limits what it can be. */
  limited: boolean;
};
type Type = { def: any };

/** Every value the project schema knows, read from the schema itself. */
export function leaves(root: unknown = stored): Leaf[] {
  const found = new Map<string, Leaf>();
  function walk(type: Type, path: string, optional: boolean) {
    const inner = itemType(type as z.ZodType);
    if (inner) return walk(inner as unknown as Type, path, optional);
    const { def } = type;
    const join = (key: string) => (path ? path + "." : "") + key;
    switch (def.type) {
      case "object":
        for (const [key, value] of Object.entries(def.shape))
          walk(value as Type, join(key), false);
        return;
      case "array":
        return walk(def.element, path, optional);
      case "record":
        return walk(def.valueType, join("*"), optional);
      case "optional":
      case "default":
      case "nullable":
        return walk(def.innerType, path, true);
      case "union":
        for (const option of def.options) walk(option, path, optional);
        return;
      case "pipe":
        throw Error("Wrap " + path + " in item(), so its shape can be read");
    }
    const old = found.get(path);
    if (old && old.type === "string") return;
    found.set(path, {
      path,
      type: def.type,
      optional,
      limited: !!def.checks?.length || def.type !== "string",
    });
  }
  walk(root as Type, "", false);
  return [...found.values()];
}

/** What a generated project holds at a path. */
export type Make = {
  text: (path: string, limited: boolean) => string;
  number: (path: string) => number;
  boolean: (path: string) => boolean;
  /** How many items a list or record gets. */
  many: (path: string) => number;
  keep: (path: string) => boolean;
  pick: <T>(list: readonly T[]) => T;
};
/** Builds a project with everything the schema allows. */
export function build(make: Make): any {
  function value(type: Type, path: string): any {
    const inner = itemType(type as z.ZodType);
    if (inner) return value(inner as unknown as Type, path);
    const { def } = type;
    const join = (key: string) => (path ? path + "." : "") + key;
    switch (def.type) {
      case "object": {
        const result: Record<string, unknown> = {};
        for (const [key, part] of Object.entries(def.shape) as [string, Type][])
          if (part.def.type !== "optional" || make.keep(join(key)))
            result[key] = value(part, join(key));
        return result;
      }
      case "array":
        return Array.from({ length: make.many(path) }, () =>
          value(def.element, path),
        );
      case "record":
        return Object.fromEntries(
          ["fr", "el", "de"]
            .slice(0, make.many(path))
            .map((key) => [key, value(def.valueType, join("*"))]),
        );
      case "optional":
      case "default":
        return value(def.innerType, path);
      case "union":
        return value(make.pick(def.options), path);
      case "literal":
        return def.values[0];
      case "enum":
        return make.pick(Object.values(def.entries));
      case "number":
        return make.number(path);
      case "boolean":
        return make.boolean(path);
      case "string":
        return make.text(path, !!def.checks?.length);
    }
    throw Error("Unknown type " + def.type + " at " + path);
  }
  return value(stored as unknown as Type, "");
}
/** Every text in a project with its path, as the schema names it. */
export function texts(project: unknown) {
  const found: { path: string; value: string; at: string }[] = [];
  const records =
    /(^|\.)(translations|approvals|translatedFrom|takes|presets\.options)$/;
  function walk(value: unknown, path: string, at: string) {
    if (typeof value === "string") found.push({ path, value, at });
    else if (Array.isArray(value))
      value.forEach((x, i) => walk(x, path, at + "[" + i + "]"));
    else if (value && typeof value === "object")
      for (const [key, x] of Object.entries(value))
        walk(
          x,
          (path ? path + "." : "") + (records.test(path) ? "*" : key),
          at + "." + key,
        );
  }
  walk(project, "", "");
  return found;
}
/** The paths a text in the trash had before it was deleted. */
export function livePaths(path: string) {
  const rest = /^trash\.item\.(.*)$/.exec(path)?.[1];
  if (!rest) return [path];
  return [
    "acts",
    "acts.chapters",
    "acts.chapters.scenes",
    "entries",
    "snippets",
    "chats",
  ].map((root) => root + "." + rest);
}
