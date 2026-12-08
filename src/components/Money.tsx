import { formatINR } from '@/lib/money';

export function Money({ paise, decimals = true, className }: { paise: number | null | undefined; decimals?: boolean; className?: string }) {
  return <span className={`num${className ? ` ${className}` : ''}`}>{paise == null ? '—' : formatINR(paise, { decimals })}</span>;
}
