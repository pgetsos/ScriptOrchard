export type Loss = { reason: string; items: string[] };
const shown = 100;
/** What a file can't hold, by name, before somebody uses it. */
export function Losses({
  losses,
  title = "Before you download",
}: {
  losses: Loss[];
  title?: string;
}) {
  if (!losses.length) return null;
  const count = losses.reduce((n, l) => n + l.items.length, 0);
  return (
    <details className="format-losses" open={count <= 20}>
      <summary>
        {title} · {count}
      </summary>
      {losses.map(({ reason, items }) => (
        <div key={reason}>
          <h3>
            {reason} ({items.length})
          </h3>
          <ul>
            {items.slice(0, shown).map((item, i) => (
              <li key={i}>{item}</li>
            ))}
            {items.length > shown && (
              <li>{items.length - shown} more not shown</li>
            )}
          </ul>
        </div>
      ))}
    </details>
  );
}
