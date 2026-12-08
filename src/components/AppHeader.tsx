'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { Role } from '@/domain/types';
import { Icon, type IconName } from './Icon';

interface NavItem {
  href: string;
  label: string;
  short: string;
  icon: IconName;
}

export function navFor(roles: Role[]): NavItem[] {
  const has = (r: Role) => roles.includes(r);
  const items: NavItem[] = [{ href: '/', label: 'Home', short: 'Home', icon: 'home' }];
  if (has('requester')) items.push({ href: '/upload', label: 'Upload A Bill', short: 'Upload', icon: 'upload' });
  if (has('approver_l1') || has('approver_l2')) items.push({ href: '/approvals', label: 'Approvals', short: 'Approve', icon: 'approve' });
  if (has('finance')) items.push({ href: '/payments', label: 'Payment Runs', short: 'Pay', icon: 'pay' });
  items.push({ href: '/bills', label: 'All Bills', short: 'Bills', icon: 'list' });
  if (has('admin')) items.push({ href: '/admin', label: 'Admin', short: 'Admin', icon: 'settings' });
  else if (has('finance')) items.push({ href: '/admin/vendors', label: 'Vendors', short: 'Vendors', icon: 'user' });
  return items;
}

const isCurrent = (path: string, href: string) => (href === '/' ? path === '/' : path === href || path.startsWith(`${href}/`));

export function AppHeader({ name, email, roleLine, initials, roles }: { name: string; email: string; roleLine: string; initials: string; roles: Role[] }) {
  const path = usePathname();
  const items = navFor(roles);
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenu(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  return (
    <>
      <header className="app-header">
        <Link href="/" className="brand" aria-label="Kido Payments home">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/kido-logo-white.png" alt="Kido" width={100} height={43} />
          <span>Payments</span>
        </Link>
        <nav aria-label="Main" className="main-nav">
          {items.map((n) => (
            <Link key={n.href} href={n.href} aria-current={isCurrent(path, n.href) ? 'page' : undefined}>
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="who" ref={menuRef}>
          <span className="who-text">
            <strong>{name}</strong>
            <br />
            <span>{roleLine}</span>
          </span>
          <button type="button" className="avatar" aria-haspopup="menu" aria-expanded={menu} aria-label={`Account menu for ${name}`} onClick={() => setMenu((m) => !m)}>
            {initials.toUpperCase()}
          </button>
          {menu && (
            <div className="who-menu" role="menu">
              <p>
                <strong style={{ color: 'var(--navy)' }}>{name}</strong>
                <br />
                {email}
              </p>
              <form action="/api/auth/signout" method="post">
                <button type="submit" role="menuitem">
                  Sign out
                </button>
              </form>
            </div>
          )}
        </div>
      </header>
      <nav className="tabbar" aria-label="Main (mobile)">
        {items.slice(0, 5).map((n) => (
          <Link key={n.href} href={n.href} aria-current={isCurrent(path, n.href) ? 'page' : undefined}>
            <Icon name={n.icon} size={22} />
            {n.short}
          </Link>
        ))}
      </nav>
    </>
  );
}
