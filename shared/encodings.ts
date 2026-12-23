// Text files don't say how their letters are stored. Newer ones use UTF-8,
// which can be recognised. For older ones there is only a good guess, so the
// import screen lets the writer choose another way.

// i18n
export const encodings = {
  "windows-1252": "Western European",
  "windows-1253": "Greek",
  "windows-1251": "Cyrillic",
  "windows-1250": "Central European",
  "windows-1254": "Turkish",
  "windows-1257": "Baltic",
  "windows-1255": "Hebrew",
  "windows-1256": "Arabic",
  "iso-8859-7": "Greek, from Linux or Unix",
  macintosh: "Western European, from an old Mac",
  shift_jis: "Japanese",
  gb18030: "Chinese, simplified",
  big5: "Chinese, traditional",
  "euc-kr": "Korean",
} as const;
export type Encoding = keyof typeof encodings;
export const isEncoding = (name: unknown): name is Encoding =>
  typeof name === "string" && Object.hasOwn(encodings, name);

const decoder = (name: string, fatal = false) =>
  new TextDecoder(name, { fatal });
/** Bytes that are letters of another script in every Windows encoding. */
const isLetter = (byte: number) => byte >= 0xc0;
/**
 * Western languages have a letter with an accent here and there. Whole words
 * of such bytes are in another script.
 */
function guess(bytes: Uint8Array): Encoding {
  const count = Array.from({ length: 256 }, () => 0);
  let letters = 0,
    joined = 0;
  for (let i = 0; i < bytes.length && letters < 20_000; i++) {
    if (!isLetter(bytes[i])) continue;
    letters++;
    count[bytes[i]]++;
    if (isLetter(bytes[i + 1]) || (i && isLetter(bytes[i - 1]))) joined++;
  }
  if (joined * 2 < letters || !letters) return "windows-1252";
  const sum = (list: number[]) => list.reduce((n, byte) => n + count[byte], 0);
  // The most frequent letters: α, ο, τ and vowels with an accent in Greek,
  // where Cyrillic has seldom ones, and а, о, и the other way round.
  const greek = sum([0xe1, 0xef, 0xf4, 0xdc, 0xdd, 0xde, 0xdf]),
    cyrillic = sum([0xe0, 0xee, 0xe8]);
  return greek >= cyrillic ? "windows-1253" : "windows-1251";
}

export type Decoded = {
  text: string;
  /** Set if the file doesn't say and the letters could be others. */
  encoding?: Encoding;
  /** How many letters can't be read. "�" stands in their place. */
  damaged?: number;
};
/** The text of a file, or nothing if it holds no text. */
export function decodeText(
  bytes: Uint8Array,
  wanted?: Encoding,
): Decoded | undefined {
  const starts = (...signs: number[]) => signs.every((x, i) => bytes[i] === x);
  let result: Decoded;
  // TextDecoder takes away the mark at the start of a file itself.
  if (starts(0xff, 0xfe)) result = { text: decoder("utf-16le").decode(bytes) };
  else if (starts(0xfe, 0xff))
    result = { text: decoder("utf-16be").decode(bytes) };
  else if (bytes.includes(0)) {
    // Every second byte of a space is 0 in UTF-16.
    let even = 0,
      odd = 0;
    for (let i = 0; i < bytes.length && i < 20_000; i++)
      if (!bytes[i]) {
        if (i % 2) odd++;
        else even++;
      }
    if (Math.min(even, odd) * 10 > Math.max(even, odd)) return;
    result = {
      text: decoder(odd > even ? "utf-16le" : "utf-16be").decode(bytes),
    };
  } else
    try {
      result = { text: decoder("utf-8", true).decode(bytes) };
    } catch {
      const text = decoder("utf-8").decode(bytes),
        damaged = text.split("\ufffd").length - 1;
      // A few damaged letters don't make it another encoding.
      if (!wanted && (text.match(/[^\x00-\x7f]/g)?.length ?? 0) > damaged * 10)
        result = { text, damaged };
      else {
        const encoding = wanted ?? guess(bytes);
        result = { text: decoder(encoding).decode(bytes), encoding };
      }
    }
  const start = result.text.slice(0, 20_000),
    signs = start.match(/[\x00-\x08\x0e-\x1f]/g)?.length ?? 0;
  return signs * 50 > start.length ? undefined : result;
}
