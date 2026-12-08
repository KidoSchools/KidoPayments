'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

export interface AdminLink {
  href: string;
  label: string;
  count?: number;
}

export function AdminNav({ links }: { links: AdminLink[] }) {
  const path = usePathname();
  return (
    <nav className="side-nav" aria-label="Admin">
      {links.map((l) => (
        <Link key={l.href} href={l.href} aria-current={path === l.href || path.startsWith(`${l.href}/`) ? 'page' : undefined}>
          {l.label}
          {l.count ? <span className="badge">{l.count}</span> : null}
        </Link>
      ))}
    </nav>
  );
}
