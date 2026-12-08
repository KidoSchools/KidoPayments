'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Icon } from '@/components/Icon';
import { useToast } from '@/components/Toast';
import { WEEKDAYS, type RunMode, type Weekday } from '@/domain/paymentRuns';
import { ApiError, apiFetch } from '@/lib/client';
import { formatDate } from '@/lib/dates';

export interface ScheduleJson {
  mode: RunMode;
  weekdays: Weekday[];
  monthDates: number[];
  dates: string[];
  extraDates: string[];
  skippedDates: string[];
  cutOffDays: number;
  defaultTermsDays: number;
}

const day = (s: string) => s.slice(0, 10);

/** A list of dates with an add box, for specific / extra / skipped runs. */
function DateList({ id, label, values, onChange }: { id: string; label: string; values: string[]; onChange: (v: string[]) => void }) {
  const [next, setNext] = useState('');
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="row">
        <input id={id} type="date" className="input" value={next} onChange={(e) => setNext(e.target.value)} style={{ maxWidth: 190 }} />
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={!next}
          onClick={() => {
            if (!values.map(day).includes(next)) onChange([...values, next].sort());
            setNext('');
          }}
        >
          Add
        </button>
      </div>
      {values.length > 0 && (
        <div className="chips">
          {values.map((v) => (
            <button key={v} type="button" className="chip" aria-label={`Remove ${formatDate(v)}`} onClick={() => onChange(values.filter((x) => x !== v))}>
              {formatDate(v)} ×
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function ScheduleForm({ schedule, upcoming }: { schedule: ScheduleJson; upcoming: string[] }) {
  const router = useRouter();
  const toast = useToast();
  const [s, setS] = useState({ ...schedule, monthText: schedule.monthDates.map((d) => (d === 0 ? 'last' : String(d))).join(', ') });
  const [error, setError] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});

  const monthDates = s.monthText
    .split(/[,\s]+/)
    .filter(Boolean)
    .map((t) => (t.toLowerCase() === 'last' ? 0 : Number(t)))
    .filter((n) => Number.isInteger(n) && n >= 0 && n <= 31);

  const save = async () => {
    setError('');
    setFields({});
    try {
      await apiFetch('/api/settings', {
        method: 'PUT',
        json: {
          schedule: {
            mode: s.mode,
            weekdays: s.weekdays,
            monthDates,
            dates: s.dates.map(day),
            extraDates: s.extraDates.map(day),
            skippedDates: s.skippedDates.map(day),
            cutOffDays: Number(s.cutOffDays),
            defaultTermsDays: Number(s.defaultTermsDays),
          },
        },
      });
      toast({ text: 'Payment run schedule saved' });
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof ApiError) setFields(e.fields);
    }
  };

  return (
    <div className="grid-main-side">
      <section className="card" aria-labelledby="sched-h">
        <h2 id="sched-h" className="card-title">
          Payment Run Schedule
        </h2>
        <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="field-label">Runs happen</legend>
          <div className="radio-cards">
            {(
              [
                ['weekly', 'Every week', 'On chosen days'],
                ['monthly', 'Every month', 'On chosen dates'],
                ['dates', 'On set dates', 'Pick each date'],
              ] as const
            ).map(([mode, title, sub]) => (
              <label key={mode} className="radio-card">
                <input type="radio" name="mode" checked={s.mode === mode} onChange={() => setS({ ...s, mode })} />
                <span>
                  <strong>{title}</strong>
                  <br />
                  <span className="small muted">{sub}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        {s.mode === 'weekly' && (
          <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="field-label">Days</legend>
            <div className="chips">
              {WEEKDAYS.map((d) => (
                <button key={d} type="button" className="chip" aria-pressed={s.weekdays.includes(d)} onClick={() => setS({ ...s, weekdays: s.weekdays.includes(d) ? s.weekdays.filter((x) => x !== d) : [...s.weekdays, d] })}>
                  {d}
                </button>
              ))}
            </div>
            {fields.weekdays && <span className="field-error">{fields.weekdays}</span>}
          </fieldset>
        )}
        {s.mode === 'monthly' && (
          <div className="field" style={{ maxWidth: 360 }}>
            <label htmlFor="s-month">Dates of the month</label>
            <input id="s-month" className="input" value={s.monthText} onChange={(e) => setS({ ...s, monthText: e.target.value })} placeholder="e.g. 5, 20, last" />
            <span className="field-hint">Separate with commas. “last” is the last day. Weekend dates move to the Friday before.</span>
            {fields.monthDates && <span className="field-error">{fields.monthDates}</span>}
          </div>
        )}
        {s.mode === 'dates' && <DateList id="s-dates" label="Run dates" values={s.dates} onChange={(dates) => setS({ ...s, dates })} />}

        <div className="fields-grid">
          <DateList id="s-extra" label="Extra runs" values={s.extraDates} onChange={(extraDates) => setS({ ...s, extraDates })} />
          <DateList id="s-skip" label="Skip these dates" values={s.skippedDates} onChange={(skippedDates) => setS({ ...s, skippedDates })} />
        </div>

        <div className="fields-grid">
          <div className="field">
            <label htmlFor="s-cutoff">Cut-off (days before a run)</label>
            <input id="s-cutoff" className="input" type="number" min={0} max={14} value={s.cutOffDays} onChange={(e) => setS({ ...s, cutOffDays: Number(e.target.value) })} />
            <span className="field-hint">Bills approved after the cut-off go to the next run, unless urgent.</span>
          </div>
          <div className="field">
            <label htmlFor="s-terms">Default payment terms (days)</label>
            <input id="s-terms" className="input" type="number" min={0} max={365} value={s.defaultTermsDays} onChange={(e) => setS({ ...s, defaultTermsDays: Number(e.target.value) })} />
            <span className="field-hint">Used when the bill and the vendor don’t give a due date.</span>
          </div>
        </div>

        {error && (
          <div className="notice notice-warn" role="alert">
            {error}
          </div>
        )}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-primary" onClick={save}>
            Save schedule
          </button>
        </div>
      </section>

      <section className="card" aria-labelledby="upcoming-h">
        <h2 id="upcoming-h" className="card-title">
          Next Runs
        </h2>
        {upcoming.length === 0 ? (
          <p className="muted small">No runs in the next 120 days.</p>
        ) : (
          <ul className="stack" style={{ listStyle: 'none', padding: 0, margin: 0, gap: 8 }}>
            {upcoming.map((d) => (
              <li key={d} className="row small">
                <Icon name="pay" size={16} /> {formatDate(d)}
              </li>
            ))}
          </ul>
        )}
        <p className="small muted" style={{ margin: 0 }}>
          Updates after you save.
        </p>
      </section>
    </div>
  );
}
