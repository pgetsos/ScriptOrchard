import { title } from "./linkNames";
import { groupOf, type Link } from "./links";
import type { Studio } from "./store";
import { t } from "./i18n";

/** Family tree drawn from Parent/Guardian links, partners side by side. */
export function FamilyTree({
  s,
  links,
  pick,
}: {
  s: Studio;
  links: Link[];
  pick: (key: string) => void;
}) {
  const fam = links.filter((l) => groupOf(l.kind) === "Family");
  const down = (key: string) =>
    fam.filter(
      (l) => l.source === key && (l.kind === "Parent" || l.kind === "Guardian"),
    );
  const hasParent = (key: string) =>
    fam.some(
      (l) => l.target === key && (l.kind === "Parent" || l.kind === "Guardian"),
    );
  const people = [...new Set(fam.flatMap((l) => [l.source, l.target]))];
  const roots = people.filter((k) => !hasParent(k));
  const placed = new Set<string>();
  function node(key: string, trail: string[]): React.ReactNode {
    if (trail.includes(key))
      return (
        <small>
          {t("Loop", {}, "family")} · {title(s.p, key)}
        </small>
      );
    placed.add(key);
    const partners = fam
      .filter(
        (l) => l.kind === "Partner" && (l.source === key || l.target === key),
      )
      .map((l) => (l.source === key ? l.target : l.source));
    partners.forEach((x) => placed.add(x));
    const kids = [key, ...partners]
      .flatMap(down)
      .filter((l, i, all) => all.findIndex((x) => x.target === l.target) === i);
    return (
      <li key={key}>
        <div className="family-couple">
          <button onClick={() => pick(key)}>{title(s.p, key)}</button>
          {partners.map((x) => (
            <span key={x}>
              <span aria-hidden="true">＋</span>
              <button onClick={() => pick(x)}>{title(s.p, x)}</button>
            </span>
          ))}
          {fam
            .filter(
              (l) =>
                l.kind === "Sibling" && (l.source === key || l.target === key),
            )
            .map((l) => {
              const sib = l.source === key ? l.target : l.source;
              return (
                <small key={l.key} className="family-note">
                  {t("sibling of {name}", { name: title(s.p, sib) })}
                </small>
              );
            })}
        </div>
        {kids.length > 0 && trail.length < 12 && (
          <ul>
            {kids.map((l) => (
              <li key={l.key}>
                {l.kind === "Guardian" && (
                  <small className="family-note">{t("ward")}</small>
                )}
                <ul>{node(l.target, [...trail, key])}</ul>
              </li>
            ))}
          </ul>
        )}
      </li>
    );
  }
  if (!fam.length)
    return (
      <div className="empty-state">
        <h3>{t("No family links yet")}</h3>
        <p>
          {t(
            "Choose “is a parent of”, “is the partner of”, “is a sibling of” or “is the guardian of” in the form to start a family tree.",
          )}
        </p>
      </div>
    );
  // Partners render together, so skip a root already drawn beside one.
  const trees: React.ReactNode[] = [];
  for (const k of roots.length ? roots : people.slice(0, 1))
    if (!placed.has(k)) trees.push(<ul key={k}>{node(k, [])}</ul>);
  return <div className="family-tree">{trees}</div>;
}
