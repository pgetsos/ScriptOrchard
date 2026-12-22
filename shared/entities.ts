const named: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
  ndash: "\u2013",
  mdash: "\u2014",
  hellip: "\u2026",
  lsquo: "\u2018",
  rsquo: "\u2019",
  ldquo: "\u201c",
  rdquo: "\u201d",
  shy: "\u00ad",
};
export function decodeEntities(text: string) {
  if (!text.includes("&")) return text;
  return text.replace(
    /&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi,
    (whole, key: string) => {
      if (key[0] !== "#") return named[key.toLowerCase()] ?? whole;
      const code =
        key[1] === "x" || key[1] === "X"
          ? parseInt(key.slice(2), 16)
          : parseInt(key.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    },
  );
}
