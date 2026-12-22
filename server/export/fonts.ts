import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

// The fonts PDF files are set in. The build copies them to release/fonts, so
// a server needs no font packages. Tests and development without a build read
// them from the packages.

const google = (family: string, name: string, weight: string) => ({
  pack: "@expo-google-fonts/" + family,
  path: weight + "/" + name + "_" + weight + ".ttf",
});
export const fontFiles = {
  serif: google("noto-serif", "NotoSerif", "400Regular"),
  serifBold: google("noto-serif", "NotoSerif", "700Bold"),
  serifItalic: google("noto-serif", "NotoSerif", "400Regular_Italic"),
  serifBoldItalic: google("noto-serif", "NotoSerif", "700Bold_Italic"),
  mono: google("courier-prime", "CourierPrime", "400Regular"),
  monoBold: google("courier-prime", "CourierPrime", "700Bold"),
  monoItalic: google("courier-prime", "CourierPrime", "400Regular_Italic"),
  monoBoldItalic: google("courier-prime", "CourierPrime", "700Bold_Italic"),
  sans: google("noto-sans", "NotoSans", "400Regular"),
  sansBold: google("noto-sans", "NotoSans", "700Bold"),
  sansItalic: google("noto-sans", "NotoSans", "400Regular_Italic"),
  sansBoldItalic: google("noto-sans", "NotoSans", "700Bold_Italic"),
  hebrew: google("noto-sans-hebrew", "NotoSansHebrew", "400Regular"),
  hebrewBold: google("noto-sans-hebrew", "NotoSansHebrew", "700Bold"),
  arabic: google("noto-naskh-arabic", "NotoNaskhArabic", "400Regular"),
  arabicBold: google("noto-naskh-arabic", "NotoNaskhArabic", "700Bold"),
  thai: google("noto-sans-thai", "NotoSansThai", "400Regular"),
  thaiBold: google("noto-sans-thai", "NotoSansThai", "700Bold"),
  emoji: google("noto-emoji", "NotoEmoji", "400Regular"),
  // Several megabytes each, so only one weight. Bold is drawn with a stroke.
  chinese: google("noto-sans-sc", "NotoSansSC", "400Regular"),
  japanese: google("noto-sans-jp", "NotoSansJP", "400Regular"),
  korean: google("noto-sans-kr", "NotoSansKR", "400Regular"),
} as const;
export type FontName = keyof typeof fontFiles;

const root = new URL("../../", import.meta.url);
/** The copy of a font file that a build makes. */
export const builtName = (name: FontName) =>
  fontFiles[name].path.split("/").at(-1)!;
export function fontPath(name: FontName) {
  const { pack, path } = fontFiles[name];
  const built = new URL("release/fonts/" + builtName(name), root);
  if (existsSync(built)) return fileURLToPath(built);
  const source = new URL("node_modules/" + pack + "/" + path, root);
  if (existsSync(source)) return fileURLToPath(source);
  throw Error("Missing font " + builtName(name) + ". Run npm run build.");
}

/** A regular face, and what stands in for its bold and italic ones. */
type Family = {
  regular: FontName;
  bold?: FontName;
  italic?: FontName;
  boldItalic?: FontName;
};
const families = {
  serif: {
    regular: "serif",
    bold: "serifBold",
    italic: "serifItalic",
    boldItalic: "serifBoldItalic",
  },
  mono: {
    regular: "mono",
    bold: "monoBold",
    italic: "monoItalic",
    boldItalic: "monoBoldItalic",
  },
  sans: {
    regular: "sans",
    bold: "sansBold",
    italic: "sansItalic",
    boldItalic: "sansBoldItalic",
  },
  hebrew: { regular: "hebrew", bold: "hebrewBold" },
  arabic: { regular: "arabic", bold: "arabicBold" },
  thai: { regular: "thai", bold: "thaiBold" },
  emoji: { regular: "emoji" },
  chinese: { regular: "chinese" },
  japanese: { regular: "japanese" },
  korean: { regular: "korean" },
} satisfies Record<string, Family>;
export type FamilyName = keyof typeof families;
/** Families that a whole file can be set in. */
export type Base = "serif" | "sans" | "mono";

export type Look = { bold?: boolean; italic?: boolean };
export type Face = {
  font: FontName;
  /** Draw bold with a stroke, because the family has no bold face. */
  stroke: boolean;
  /** Slant the letters, because the family has no italic face. */
  slant: boolean;
};
export function face(name: FamilyName, { bold, italic }: Look): Face {
  const family: Family = families[name];
  const exact =
    bold && italic
      ? family.boldItalic
      : bold
        ? family.bold
        : italic
          ? family.italic
          : family.regular;
  if (exact) return { font: exact, stroke: false, slant: false };
  return {
    font: (bold && family.bold) || family.regular,
    stroke: !!bold && !family.bold,
    // Pictures stay upright.
    slant: !!italic && name !== "emoji",
  };
}

/**
 * Families to look for a character in. The Chinese, Japanese and Korean fonts
 * share many characters but draw them differently, so the one that fits the
 * manuscript comes first.
 */
export function familyOrder(base: Base, language: string) {
  const eastern: FamilyName[] = ["chinese", "japanese", "korean"];
  const own = /^ja(?:-|$)/i.test(language)
    ? "japanese"
    : /^ko(?:-|$)/i.test(language)
      ? "korean"
      : "chinese";
  eastern.sort((a, b) => Number(b === own) - Number(a === own));
  const western: FamilyName[] = [
    base,
    ...(["serif", "sans"] as const).filter((name) => name !== base),
    "hebrew",
    "arabic",
    "thai",
    "emoji",
  ];
  return { western, eastern };
}
