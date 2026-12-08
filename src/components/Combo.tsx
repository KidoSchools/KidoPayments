'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';

export interface ComboOption {
  id: string;
  label: string;
  meta?: string;
}

/**
 * Type-to-search picker: keyboard navigation, highlighted matches, a count line,
 * an empty note and an optional footer action (e.g. "+ Attach a new one").
 */
export function Combo({
  id: givenId,
  options,
  value,
  onChange,
  placeholder = 'Type to search',
  emptyText = 'Nothing matches.',
  footer,
  invalid,
  disabled,
  ariaLabel,
  onQuery,
}: {
  id?: string;
  options: ComboOption[];
  value: string | null;
  onChange: (id: string | null) => void;
  placeholder?: string;
  emptyText?: string;
  footer?: { label: string; onClick: () => void };
  invalid?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  /** Called as the person types, for server-side search. */
  onQuery?: (q: string) => void;
}) {
  const autoId = useId();
  const id = givenId ?? autoId;
  const listId = `${id}-list`;
  const selected = options.find((o) => o.id === value) ?? null;
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const wrap = useRef<HTMLDivElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => `${o.label} ${o.meta ?? ''}`.toLowerCase().includes(q));
  }, [options, query]);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  const pick = (o: ComboOption) => {
    onChange(o.id);
    setQuery('');
    setOpen(false);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(a + 1, filtered.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === 'Enter' && open) {
      e.preventDefault();
      if (filtered[active]) pick(filtered[active]);
    } else if (e.key === 'Escape') {
      setOpen(false);
      setQuery('');
    }
  };

  return (
    <div className="combo" ref={wrap}>
      <input
        id={id}
        className="input"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && filtered[active] ? `${id}-opt-${active}` : undefined}
        aria-invalid={invalid || undefined}
        aria-label={ariaLabel}
        disabled={disabled}
        placeholder={selected ? selected.label : placeholder}
        value={open ? query : (selected?.label ?? '')}
        onFocus={() => {
          setOpen(true);
          setActive(0);
        }}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setActive(0);
          onQuery?.(e.target.value);
        }}
        onKeyDown={onKey}
        autoComplete="off"
      />
      {open && !disabled && (
        <ul className="combo-list" id={listId} role="listbox">
          <li className="combo-meta" aria-hidden="true">
            {filtered.length === options.length ? `${options.length} to choose from` : `${filtered.length} of ${options.length} match`}
          </li>
          {filtered.length === 0 && <li className="combo-meta">{emptyText}</li>}
          {filtered.map((o, i) => (
            <li
              key={o.id}
              id={`${id}-opt-${i}`}
              role="option"
              aria-selected={i === active}
              className="combo-option"
              onMouseDown={(e) => {
                e.preventDefault();
                pick(o);
              }}
              onMouseEnter={() => setActive(i)}
            >
              <span>{highlight(o.label, query)}</span>
              {o.meta && <span className="muted small">{o.meta}</span>}
            </li>
          ))}
          {footer && (
            <li className="combo-footer">
              <button
                type="button"
                className="btn-link"
                onMouseDown={(e) => {
                  e.preventDefault();
                  setOpen(false);
                  footer.onClick();
                }}
              >
                {footer.label}
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

function highlight(text: string, q: string) {
  const query = q.trim();
  if (!query) return text;
  const i = text.toLowerCase().indexOf(query.toLowerCase());
  if (i < 0) return text;
  return (
    <>
      {text.slice(0, i)}
      <mark>{text.slice(i, i + query.length)}</mark>
      {text.slice(i + query.length)}
    </>
  );
}
