import type { EnvelopeUsage } from '@/domain/envelope';
import { formatINR } from '@/lib/money';

/** Paid / in approval / this bill against an email approval or PO limit. */
export function UsageBar({ usage }: { usage: EnvelopeUsage }) {
  const scale = Math.max(usage.limit, usage.after, 1);
  const pct = (v: number) => `${Math.max(0, (v / scale) * 100)}%`;
  const thisWithin = Math.max(0, Math.min(usage.thisBill, usage.limit - usage.paid - usage.pending));
  const over = usage.overBy > 0 ? Math.min(usage.overBy, usage.thisBill + usage.pending + usage.paid) : 0;
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div
        className="usage-bar"
        role="img"
        aria-label={`Approved ${formatINR(usage.limit)}. Paid ${formatINR(usage.paid)}, in approval ${formatINR(usage.pending)}, this bill ${formatINR(usage.thisBill)}.`}
      >
        <span className="paid" style={{ width: pct(usage.paid) }} />
        <span className="pending" style={{ width: pct(usage.pending) }} />
        <span className="this" style={{ width: pct(thisWithin) }} />
        {over > 0 && <span className="over" style={{ width: pct(over) }} />}
        <span className="limit" style={{ left: pct(usage.limit) }} />
      </div>
      <div className="legend">
        <span>
          <i style={{ background: 'var(--navy)' }} />
          Paid {formatINR(usage.paid)}
        </span>
        <span>
          <i style={{ background: '#7fa3c7' }} />
          In approval {formatINR(usage.pending)}
        </span>
        <span>
          <i style={{ background: 'var(--orange)' }} />
          This bill {formatINR(usage.thisBill)}
        </span>
        <span>
          <i style={{ background: '#000', width: 2 }} />
          Approved {formatINR(usage.limit)}
        </span>
      </div>
    </div>
  );
}
