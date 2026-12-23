// Sentences with values in them. The server and shared code write English. They
// send the pattern along, so that the interface can say it in another language.

export type Values = Record<string, string | number>;
/** "{n} scene" and "{n} scenes". Other languages have more forms or fewer. */
export type Forms = { one: string; other: string };
export type Message = { text: string | Forms; values: Values };

/** Puts values into a pattern. A value is never read as a pattern itself. */
export const fill = (
  text: string,
  values: Values = {},
  show: (value: string | number) => string = String,
) =>
  text.replace(/\{(\w+)\}/g, (all, name) =>
    Object.hasOwn(values, name) ? show(values[name]) : all,
  );

/** A sentence of shared code, which the interface shows with t(). */
export const message = (
  text: Message["text"],
  values: Values = {},
): Message => ({ text, values });

/**
 * How shared code says something: in English, or with t() for the interface.
 * What is saved, exported or compared is always said in English.
 */
export type Say = (message: Message) => string;

export const english: Say = ({ text, values }) =>
  fill(
    typeof text === "string" ? text : values.n === 1 ? text.one : text.other,
    values,
    (value) => value.toLocaleString("en"),
  );

/** The answer to a request: `error` in English, and what it is made of. */
export const refusal = (text: Message["text"], values: Values) => ({
  error: english({ text, values }),
  text,
  values,
});

/** An error whose message has values in it. */
export const problem = (
  text: Message["text"],
  values: Values,
  Kind: new (message: string) => Error = Error,
) => Object.assign(new Kind(english({ text, values })), { text, values });

/** The answer for an error, with its pattern when it has one. */
export function answer(error: unknown) {
  const { message, text, values } = error as Error & Partial<Message>;
  return text && values ? { error: message, text, values } : { error: message };
}
