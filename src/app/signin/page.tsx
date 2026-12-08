import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { Icon } from '@/components/Icon';
import { isGoogleSignInConfigured } from '@/lib/config';
import { SESSION_COOKIE } from '@/lib/session';
import { actorFromToken } from '@/server/context';
import { BLOCKED_COOKIE } from '@/server/google';

export const metadata: Metadata = { title: 'Sign in' };
export const dynamic = 'force-dynamic';

const NOTES: Record<string, string> = {
  not_configured: 'Google sign-in isn’t set up yet. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to the server settings.',
  expired: 'That sign-in took too long. Please try again.',
  error: 'We couldn’t sign you in with Google. Please try again.',
};

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const { status } = await searchParams;
  const store = await cookies();
  if (!status && (await actorFromToken(store.get(SESSION_COOKIE)?.value).catch(() => null))) redirect('/');

  const email = store.get(BLOCKED_COOKIE)?.value ?? '';
  const blocked = status === 'pending' || status === 'wrong_domain';
  const noAccess = status === 'pending';
  const note = status ? NOTES[status] : undefined;
  const configured = isGoogleSignInConfigured();

  return (
    <div className="signin">
      <section className="signin-hero">
        <div className="signin-brand">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/kido-logo-white.png" alt="Kido" width={152} height={65} />
          <span>Payments</span>
        </div>
        <h1>every bill, approved and paid, on time</h1>
      </section>

      <section className="signin-panel">
        <div className="signin-box">
          {!blocked && (
            <>
              <h2 className="signin-title">Sign In To Kido Payments</h2>
              {note && (
                <div className="notice notice-warn" role="alert">
                  {note}
                </div>
              )}
              <a className="btn btn-secondary btn-block signin-btn" href="/api/auth/google" aria-disabled={!configured || undefined}>
                <Icon name="google" color="var(--navy)" />
                Continue with Google
              </a>
            </>
          )}

          {blocked && (
            <>
              <div role="alert" className="signin-blocked">
                <span className="lock-badge" aria-hidden="true">
                  <Icon name="lock" size={26} color="var(--warn-text)" />
                </span>
                <h2 className="signin-title">{noAccess ? 'You Don’t Have Access Yet' : 'Use Your Kido Account'}</h2>
                {noAccess ? (
                  <p>
                    {email ? <strong className="blocked-email">{email}</strong> : 'Your account'} hasn’t been added to Kido Payments.
                  </p>
                ) : (
                  <>
                    {email && (
                      <p>
                        You signed in as <strong className="blocked-email">{email}</strong>.
                      </p>
                    )}
                    <p>Kido Payments only works with @kidoschools.in Google accounts. Sign in with your work account.</p>
                  </>
                )}
              </div>
              {noAccess && (
                <a className="btn btn-primary btn-block signin-btn" href="/api/auth/google">
                  Try again
                </a>
              )}
              <a className="btn btn-secondary btn-block signin-btn" href="/api/auth/google">
                <Icon name="google" color="var(--navy)" />
                Use a different Google account
              </a>
            </>
          )}

          <p className="small" style={{ textAlign: 'center', margin: 0 }}>
            Trouble signing in? Write an email to <a href="mailto:finance.india@kidoschools.in">finance.india@kidoschools.in</a>
          </p>
        </div>
      </section>
    </div>
  );
}
