'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Icon } from '@/components/Icon';
import { ImportErrors, type RowError } from '@/components/ImportErrors';
import { useToast } from '@/components/Toast';
import { apiFetch } from '@/lib/client';
import { csvDataUrl, PAST_BILLS_TEMPLATE } from '@/lib/csvTemplates';

export interface CategoryScore {
  categoryId: string;
  code: string;
  name: string;
  tested: number;
  suggested: number;
  correct: number;
}

interface Overview {
  imported: number;
  fromPaidBills: number;
  vendors: number;
  paidNotLearned: number;
  live: { suggested: number; kept: number; byCategory: CategoryScore[] };
}

interface PastBillsResult {
  total: number;
  ready: number;
  bills: number;
  errors: RowError[];
  errorCount: number;
  unmatchedCategories: { value: string; count: number }[];
  vendors: number;
  imported: number | null;
}

interface AccuracyCheck {
  tested: number;
  suggested: number;
  correct: number;
  newVendors: number;
  byCategory: CategoryScore[];
  confusions: { actual: string; predicted: string; count: number }[];
  ai: { tried: number; correct: number } | null;
}

const AI_SAMPLE = 40;
const n = (x: number) => x.toLocaleString('en-IN');
const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : '—');

export function LearningAdmin({ overview, categories, aiReady }: { overview: Overview; categories: { total: number; described: number }; aiReady: boolean }) {
  return (
    <>
      <section className="card stack" aria-labelledby="learn-h">
        <h2 id="learn-h" className="card-title" style={{ margin: 0 }}>
          Category Learning
        </h2>
        <p className="small muted" style={{ margin: 0 }}>
          When a bill is read, the app suggests its cost category from how that vendor’s earlier bills were booked. When that doesn’t settle it, the AI
          decides, using your category descriptions, the vendor’s history and similar past bills. Every bill Finance pays is learned from, including any
          change to its category, so suggestions keep improving.
        </p>
        <div className="tiles">
          <div className="tile" style={{ cursor: 'default' }}>
            <span>Past bills imported</span>
            <strong>{n(overview.imported)}</strong>
          </div>
          <div className="tile" style={{ cursor: 'default' }}>
            <span>Learned from paid bills</span>
            <strong>{n(overview.fromPaidBills)}</strong>
          </div>
          <div className="tile" style={{ cursor: 'default' }}>
            <span>Vendors with history</span>
            <strong>{n(overview.vendors)}</strong>
          </div>
          <div className={`tile${categories.described < categories.total ? ' warn' : ''}`} style={{ cursor: 'default' }}>
            <span>Categories described</span>
            <strong>
              {categories.described} of {categories.total}
            </strong>
          </div>
        </div>
        {categories.described < categories.total && (
          <div className="notice notice-info">
            <Icon name="info" size={18} />
            <span>
              A one-line description of what goes in each category helps most with new vendors.{' '}
              <Link href="/admin/categories">Add descriptions in Cost categories</Link>.
            </span>
          </div>
        )}
        {!aiReady && (
          <div className="notice notice-warn">
            <Icon name="alert" size={18} />
            <span>Gemini isn’t set up, so only vendor history is used. Bills from new vendors get no suggestion until it is.</span>
          </div>
        )}
      </section>
      <PastBills imported={overview.imported} />
      <AccuracyCard aiReady={aiReady} hasData={overview.imported + overview.fromPaidBills > 0} />
      <LiveCard overview={overview} />
    </>
  );
}

function PastBills({ imported }: { imported: number }) {
  const router = useRouter();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [chosen, setChosen] = useState<File[]>([]);
  const [check, setCheck] = useState<PastBillsResult | null>(null);
  const [busy, setBusy] = useState<'check' | 'save' | null>(null);
  const [error, setError] = useState('');

  const send = async (files: File[], save: boolean) => {
    setBusy(save ? 'save' : 'check');
    setError('');
    try {
      const form = new FormData();
      for (const f of files) form.append('file', f);
      const res = await apiFetch<PastBillsResult>(`/api/learning/past-bills${save ? '?save=1' : ''}`, { body: form });
      if (save) {
        toast({ text: `Imported ${n(res.imported ?? 0)} past bills` });
        setCheck(null);
        setChosen([]);
        router.refresh();
      } else {
        setCheck(res);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="card stack" aria-labelledby="past-h">
      <h2 id="past-h" className="card-title" style={{ margin: 0 }}>
        Past Bills
      </h2>
      <p className="small" style={{ margin: 0 }}>
        Upload a <strong>Zoho Books Bills export</strong> (Excel or CSV, as it comes; choose several files at once to import them together, e.g. one per company), or your own CSV of past bills. Your own file needs{' '}
        <strong>vendor_name</strong> and <strong>category</strong> (a category’s code, name or Zoho name); gstin, bill_date, amount and a rough
        description help. The file is checked first; nothing is saved until you confirm.{' '}
        <a href={csvDataUrl(PAST_BILLS_TEMPLATE)} download="past-bills-template.csv">
          Download the template
        </a>
      </p>
      {imported > 0 && <p className="small muted" style={{ margin: 0 }}>Importing again replaces the {n(imported)} past bills imported before, so include every file each time.</p>}
      <div className="row">
        <button type="button" className="btn btn-secondary" disabled={busy !== null} onClick={() => fileRef.current?.click()}>
          <Icon name="upload" size={18} /> {busy === 'check' ? 'Checking…' : 'Choose files'}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          multiple
          hidden
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = '';
            if (files.length === 0) return;
            setChosen(files);
            setCheck(null);
            void send(files, false);
          }}
        />
        {chosen.length > 0 && <span className="small muted">{chosen.map((f) => f.name).join(', ')}</span>}
      </div>
      {error && (
        <div className="notice notice-warn" role="alert">
          {error}
        </div>
      )}
      {check && chosen.length > 0 && (
        <div className="stack">
          <dl className="stat-list">
            <div>
              <dt>Rows in the file</dt>
              <dd>{n(check.total)}</dd>
            </div>
            <div>
              <dt>Rows ready</dt>
              <dd>{n(check.ready)}</dd>
            </div>
            <div>
              <dt>Bills to learn from</dt>
              <dd>{n(check.bills)}</dd>
            </div>
            <div>
              <dt>Different vendors</dt>
              <dd>{n(check.vendors)}</dd>
            </div>
            <div>
              <dt>Rows with a problem (left out)</dt>
              <dd className={check.errorCount ? 'warn' : undefined}>{n(check.errorCount)}</dd>
            </div>
          </dl>
          {check.unmatchedCategories.length > 0 && (
            <div className="notice notice-warn">
              <Icon name="alert" size={18} />
              <span>
                These names in the file match no active category. Add them to a category in Cost categories (as its Zoho account or one of its other Zoho
                names), then check again. Rows that aren’t costs, such as prepaid or intercompany accounts, can simply be left out.
                <ul style={{ margin: '6px 0 0' }}>
                  {check.unmatchedCategories.slice(0, 60).map((u) => (
                    <li key={u.value}>
                      “{u.value}”: {n(u.count)} {u.count === 1 ? 'row' : 'rows'}
                    </li>
                  ))}
                </ul>
              </span>
            </div>
          )}
          <ImportErrors errors={check.errors} total={check.errorCount} title="Rows that will be left out:" />
          <div className="row">
            <button type="button" className="btn btn-primary" disabled={busy !== null || check.bills === 0} onClick={() => void send(chosen, true)}>
              {busy === 'save' ? 'Importing…' : `Import ${n(check.bills)} past bills`}
            </button>
            <button type="button" className="btn btn-secondary" disabled={busy !== null} onClick={() => void send(chosen, false)}>
              Check again
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function AccuracyCard({ aiReady, hasData }: { aiReady: boolean; hasData: boolean }) {
  const [withAi, setWithAi] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<AccuracyCheck | null>(null);

  const run = async () => {
    setBusy(true);
    setError('');
    try {
      setResult(await apiFetch<AccuracyCheck>('/api/learning/check', { json: { aiSample: withAi ? AI_SAMPLE : 0 } }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const r = result;
  const unsettled = r ? r.tested - r.suggested : 0;
  // Estimated share right overall: history where it answered, the AI's sampled rate for the rest.
  const overall = r?.ai && r.ai.tried > 0 && r.tested > 0 ? (r.correct + (r.ai.correct / r.ai.tried) * unsettled) / r.tested : null;

  return (
    <section className="card stack" aria-labelledby="acc-h">
      <h2 id="acc-h" className="card-title" style={{ margin: 0 }}>
        Check Accuracy
      </h2>
      <p className="small" style={{ margin: 0 }}>
        Holds back the most recent 20% of past bills, predicts their categories from the older 80%, and compares with how they were actually booked.
      </p>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-primary" disabled={busy || !hasData} onClick={run}>
          {busy ? 'Checking…' : 'Check on past bills'}
        </button>
        {aiReady && (
          <label className="check">
            <input type="checkbox" checked={withAi} onChange={(e) => setWithAi(e.target.checked)} disabled={busy} /> Also try the AI on {AI_SAMPLE} bills
            history can’t settle (about {AI_SAMPLE} Gemini calls, a minute or two)
          </label>
        )}
      </div>
      {!hasData && <p className="small muted" style={{ margin: 0 }}>Import past bills first.</p>}
      {error && (
        <div className="notice notice-warn" role="alert">
          {error}
        </div>
      )}
      {r && (
        <div className="stack">
          <div className="tiles">
            <div className="tile" style={{ cursor: 'default' }}>
              <span>Right when history suggests</span>
              <strong>{pct(r.correct, r.suggested)}</strong>
              <span className="small muted">
                {n(r.correct)} of {n(r.suggested)} bills
              </span>
            </div>
            <div className="tile" style={{ cursor: 'default' }}>
              <span>Settled by history</span>
              <strong>{pct(r.suggested, r.tested)}</strong>
              <span className="small muted">
                {n(r.suggested)} of {n(r.tested)} bills; {n(r.newVendors)} from new vendors
              </span>
            </div>
            {r.ai && (
              <div className="tile" style={{ cursor: 'default' }}>
                <span>AI right on the rest</span>
                <strong>{pct(r.ai.correct, r.ai.tried)}</strong>
                <span className="small muted">
                  {n(r.ai.correct)} of {n(r.ai.tried)} sampled
                </span>
              </div>
            )}
            {overall != null && (
              <div className="tile" style={{ cursor: 'default' }}>
                <span>Estimated overall</span>
                <strong>{Math.round(overall * 100)}%</strong>
                <span className="small muted">of bills get the right category</span>
              </div>
            )}
          </div>
          <ScoreTable rows={r.byCategory} caption="By category, held-back bills" suggestedLabel="Suggested by history" />
          {r.confusions.length > 0 && (
            <div>
              <h3 className="small strong" style={{ margin: '0 0 6px' }}>
                Most common mix-ups
              </h3>
              <ul className="small" style={{ margin: 0 }}>
                {r.confusions.map((c) => (
                  <li key={`${c.actual}-${c.predicted}`}>
                    Booked as <strong>{c.actual}</strong>, suggested <strong>{c.predicted}</strong>: {n(c.count)}
                  </li>
                ))}
              </ul>
              <p className="small muted" style={{ margin: '6px 0 0' }}>Clearer descriptions for these categories, or a vendor’s usual category, help here.</p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function LiveCard({ overview }: { overview: Overview }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const { live } = overview;

  const learnEarlier = async () => {
    setBusy(true);
    try {
      const res = await apiFetch<{ learned: number }>('/api/learning/paid-bills', { method: 'POST' });
      toast({ text: `Learned from ${n(res.learned)} paid bills` });
      router.refresh();
    } catch (e) {
      toast({ text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card stack" aria-labelledby="live-h">
      <h2 id="live-h" className="card-title" style={{ margin: 0 }}>
        Paid Bills, Last 90 Days
      </h2>
      {live.suggested === 0 ? (
        <p className="small muted" style={{ margin: 0 }}>No paid bills with a suggestion yet. This shows how often the suggested category was kept.</p>
      ) : (
        <>
          <p style={{ margin: 0 }}>
            The suggested category was kept on <strong>{pct(live.kept, live.suggested)}</strong> of bills ({n(live.kept)} of {n(live.suggested)}).
          </p>
          <ScoreTable rows={live.byCategory} caption="By final category" suggestedLabel="With a suggestion" correctLabel="Kept" />
        </>
      )}
      {overview.paidNotLearned > 0 && (
        <div className="row">
          <span className="small">{n(overview.paidNotLearned)} bills were paid before learning was added.</span>
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={learnEarlier}>
            {busy ? 'Learning…' : 'Learn from them'}
          </button>
        </div>
      )}
    </section>
  );
}

function ScoreTable({ rows, caption, suggestedLabel, correctLabel = 'Right' }: { rows: CategoryScore[]; caption: string; suggestedLabel: string; correctLabel?: string }) {
  if (rows.length === 0) return null;
  return (
    <div className="table-wrap">
      <table className="table table-cards">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Category</th>
            <th scope="col" className="num">
              Bills
            </th>
            <th scope="col" className="num">
              {suggestedLabel}
            </th>
            <th scope="col" className="num">
              {correctLabel}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => (
            <tr key={s.categoryId}>
              <td data-label="Category">
                <span className="strong">{s.code}</span> · {s.name}
              </td>
              <td data-label="Bills" className="num">
                {n(s.tested)}
              </td>
              <td data-label={suggestedLabel} className="num">
                {n(s.suggested)}
              </td>
              <td data-label={correctLabel} className="num">
                {pct(s.correct, s.suggested)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
