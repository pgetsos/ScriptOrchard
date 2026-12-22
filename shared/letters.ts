// Greek and Cyrillic in plain Latin letters, for names that code can use.
const pairs =
  "ου ou αυ av ευ ev ηυ iv α a β v γ g δ d ε e ζ z η i θ th ι i κ k λ l μ m " +
  "ν n ξ x ο o π p ρ r σ s ς s τ t υ y φ f χ ch ψ ps ω o " +
  "а a б b в v г g д d е e ж zh з z и i й y к k л l м m н n о o п p р r с s " +
  "т t у u ф f х kh ц ts ч ch ш sh щ shch ъ - ы y ь - э e ю yu я ya " +
  "є ye і i ї yi ґ g ў u ђ dj ј j љ lj њ nj ћ c џ dz ѓ gj ќ kj ѕ dz ё yo " +
  "ß ss æ ae œ oe ø o đ d ł l þ th ð d ı i";
const latin = new Map<string, string>();
const words = pairs.split(" ");
for (let i = 0; i < words.length; i += 2)
  latin.set(words[i], words[i + 1].replace("-", ""));
/** Lower case Latin letters without accents. Other scripts stay as they are. */
export function toLatin(text: string) {
  // й, ї, ё and ў would lose their mark with the accents, so they go first.
  const base = text
    .normalize("NFC")
    .toLowerCase()
    .replace(/[йїёўѓќ]/g, (x) => latin.get(x)!)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "");
  let out = "";
  for (let i = 0; i < base.length; i++) {
    const two = latin.get(base.slice(i, i + 2));
    if (two !== undefined && base.length > i + 1) {
      out += two;
      i++;
    } else out += latin.get(base[i]) ?? base[i];
  }
  return out;
}
