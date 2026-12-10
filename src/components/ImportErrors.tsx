export interface RowError {
  row: number;
  message: string;
}

/** Row-by-row problems from a CSV import. */
export function ImportErrors({ errors, title, total }: { errors: RowError[]; title: string; total?: number }) {
  if (errors.length === 0) return null;
  const more = (total ?? errors.length) - Math.min(errors.length, 20);
  return (
    <div className="notice notice-warn" role="alert">
      <span>
        {title}
        <ul style={{ margin: '6px 0 0' }}>
          {errors.slice(0, 20).map((e) => (
            <li key={`${e.row}-${e.message}`}>
              Row {e.row}: {e.message}
            </li>
          ))}
        </ul>
        {more > 0 && <span className="small">…and {more.toLocaleString('en-IN')} more.</span>}
      </span>
    </div>
  );
}
