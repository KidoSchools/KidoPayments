import type { Confidence as Level } from '@/domain/types';

const LABEL: Record<Level, string> = { high: 'High', medium: 'Medium', low: 'Low' };

/** Triangle showing how sure the bill reader was. */
export function Confidence({ level, showText = false }: { level: Level; showText?: boolean }) {
  const fill = level === 'high' ? 'var(--conf-high)' : level === 'medium' ? 'var(--conf-med)' : 'var(--conf-low)';
  const stroke = level === 'medium' ? 'var(--conf-med-stroke)' : fill;
  return (
    <span className="conf" title={`${LABEL[level]} confidence`}>
      <svg width="12" height="11" viewBox="0 0 12 11" aria-hidden="true">
        <path d="M6 1 11 10H1z" fill={fill} stroke={stroke} strokeWidth="1" strokeLinejoin="round" />
      </svg>
      {showText ? LABEL[level] : <span className="sr-only">{LABEL[level]} confidence</span>}
    </span>
  );
}

export function ConfidenceKey() {
  return (
    <div className="legend" aria-label="Confidence key">
      <Confidence level="high" showText />
      <Confidence level="medium" showText />
      <Confidence level="low" showText />
    </div>
  );
}
