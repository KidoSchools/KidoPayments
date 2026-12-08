// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { navFor } from './AppHeader';
import { StatusPill, UrgentPill } from './StatusPill';

afterEach(cleanup);

describe('navFor', () => {
  const hrefs = (roles: Parameters<typeof navFor>[0]) => navFor(roles).map((n) => n.href);

  it('gives each role only its own pages', () => {
    expect(hrefs(['requester'])).toEqual(['/', '/upload', '/bills']);
    expect(hrefs(['approver_l1'])).toEqual(['/', '/approvals', '/bills']);
    expect(hrefs(['finance'])).toEqual(['/', '/payments', '/bills', '/admin/vendors']);
    expect(hrefs(['admin'])).toEqual(['/', '/bills', '/admin']);
  });

  it('shows Admin, not Vendors, to someone who is both finance and admin', () => {
    expect(hrefs(['finance', 'admin'])).toEqual(['/', '/payments', '/bills', '/admin']);
  });
});

describe('StatusPill', () => {
  it('labels each status', () => {
    render(
      <>
        <StatusPill status="awaiting_l1" />
        <StatusPill status="paid" />
        <UrgentPill />
      </>,
    );
    expect(screen.getByText('Urgent')).toHaveClass('pill-urgent');
    expect(screen.getAllByText(/./).length).toBe(3);
  });
});
