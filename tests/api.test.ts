import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { NextRequest } from 'next/server';
import { GET as listBillsRoute, POST as createBillRoute } from '@/app/api/bills/route';
import { GET as billRoute, PUT as saveBillRoute } from '@/app/api/bills/[id]/route';
import { POST as billActionRoute } from '@/app/api/bills/[id]/[action]/route';
import { POST as uploadRoute } from '@/app/api/files/route';
import { GET as fileRoute } from '@/app/api/files/[id]/route';
import { GET as mastersRoute, POST as addMasterRoute } from '@/app/api/masters/[kind]/route';
import { GET as peopleRoute } from '@/app/api/people/route';
import { GET as meRoute } from '@/app/api/me/route';
import { POST as signOutRoute } from '@/app/api/auth/signout/route';
import { GET as googleStartRoute } from '@/app/api/auth/google/route';
import { GET as paymentsRoute, POST as paymentsPostRoute } from '@/app/api/payments/[action]/route';
import { POST as utrJobRoute } from '@/app/api/jobs/zoho-utr/route';
import { LocalStorage, setStorage } from '@/server/storage';
import { setSender } from '@/server/notify';
import { resetTestDb, startTestDb, stopTestDb } from './db';
import { cookieFor, makeTeam, makeUser } from './factories';

const URL_BASE = 'http://localhost:3000';
const PDF = Buffer.from('%PDF-1.4\n%x\n');

function req(
  pathname: string,
  init: { method?: string; cookie?: string; json?: unknown; body?: BodyInit } = {},
) {
  const headers: Record<string, string> = {};
  if (init.cookie) headers.cookie = init.cookie;
  if (init.json !== undefined) headers['content-type'] = 'application/json';
  return new NextRequest(`${URL_BASE}${pathname}`, {
    method: init.method ?? 'GET',
    headers,
    body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
  });
}
const ctx = <P extends Record<string, string>>(params: P) => ({ params: Promise.resolve(params) });
const noParams = ctx({} as Record<string, never>);

describe('API routes', () => {
  let dir: string;
  let team: Awaited<ReturnType<typeof makeTeam>>;
  let requesterCookie: string;

  beforeAll(async () => {
    await startTestDb();
    dir = await mkdtemp(path.join(os.tmpdir(), 'kp-api-'));
    setStorage(new LocalStorage(dir));
    setSender(async () => {});
  });
  afterAll(async () => {
    setStorage(null);
    setSender(null);
    await rm(dir, { recursive: true, force: true });
    await stopTestDb();
  });
  beforeEach(async () => {
    await resetTestDb();
    team = await makeTeam();
    requesterCookie = await cookieFor(team.requester);
  });

  it('rejects requests without a valid session', async () => {
    expect((await meRoute(req('/api/me'), noParams)).status).toBe(401);
    expect((await meRoute(req('/api/me', { cookie: 'kp_session=forged' }), noParams)).status).toBe(401);
    const res = await meRoute(req('/api/me', { cookie: requesterCookie }), noParams);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ email: team.requester.email, roles: ['requester'] });
  });

  it('runs the bill flow end to end over HTTP', async () => {
    const form = new FormData();
    form.append('purpose', 'bill');
    form.append('file', new Blob([PDF], { type: 'application/pdf' }), 'bill.pdf');
    const up = await uploadRoute(
      req('/api/files', { method: 'POST', cookie: requesterCookie, body: form }),
      noParams,
    );
    expect(up.status).toBe(200);
    const file = await up.json();

    const created = await createBillRoute(
      req('/api/bills', { method: 'POST', cookie: requesterCookie, json: { billFileId: file.id } }),
      noParams,
    );
    expect(created.status).toBe(200);
    const bill = await created.json();

    const vendorRes = await (await import('./factories')).makeVendor();
    const saved = await saveBillRoute(
      req(`/api/bills/${bill._id}`, {
        method: 'PUT',
        cookie: requesterCookie,
        json: {
          billFileId: file.id,
          vendorId: String(vendorRes._id),
          invoiceNo: 'A-1',
          billedTo: 'kido',
          invoiceDate: '2026-11-06',
          amounts: { base: 10000, cgst: 900, sgst: 900, igst: 0, total: 11800 },
          categoryId: String(team.category._id),
          split: { method: 'single', rows: [{ costCentreId: String(team.centre._id) }] },
        },
      }),
      ctx({ id: bill._id }),
    );
    expect(saved.status).toBe(200);

    const submit = await billActionRoute(
      req(`/api/bills/${bill._id}/submit`, { method: 'POST', cookie: requesterCookie }),
      ctx({ id: bill._id, action: 'submit' }),
    );
    expect(submit.status).toBe(200);
    expect((await submit.json()).status).toBe('awaiting_l1');

    // The L1 approver can see and open it; another requester can't.
    const l1Cookie = await cookieFor(team.l1);
    expect(
      (await billRoute(req(`/api/bills/${bill._id}`, { cookie: l1Cookie }), ctx({ id: bill._id }))).status,
    ).toBe(200);
    expect(
      (await fileRoute(req(`/api/files/${file.id}`, { cookie: l1Cookie }), ctx({ id: file.id }))).headers.get(
        'content-type',
      ),
    ).toBe('application/pdf');
    const stranger = await cookieFor(await makeUser(['requester']));
    expect(
      (await billRoute(req(`/api/bills/${bill._id}`, { cookie: stranger }), ctx({ id: bill._id }))).status,
    ).toBe(404);
    expect(
      (await fileRoute(req(`/api/files/${file.id}`, { cookie: stranger }), ctx({ id: file.id }))).status,
    ).toBe(404);

    const decision = await billActionRoute(
      req(`/api/bills/${bill._id}/decision`, {
        method: 'POST',
        cookie: l1Cookie,
        json: { decision: 'approve' },
      }),
      ctx({ id: bill._id, action: 'decision' }),
    );
    expect((await decision.json()).status).toBe('awaiting_finance');

    const list = await listBillsRoute(
      req('/api/bills?status=awaiting_finance', { cookie: await cookieFor(team.admin) }),
      noParams,
    );
    expect((await list.json()).total).toBe(1);
  });

  it('limits the new bill actions to the right people over HTTP', async () => {
    const { makeVendor } = await import('./factories');
    const { Bill } = await import('@/models/Bill');
    const vendor = await makeVendor({ status: 'to_verify', createdBy: team.requester._id });
    const base = {
      requesterId: team.requester._id,
      vendorId: vendor._id,
      vendorName: 'V',
      invoiceNo: 'I-1',
      billedTo: 'kido',
      amounts: { base: 100_00, cgst: 0, sgst: 0, igst: 0, total: 100_00 },
      categoryId: team.category._id,
      split: { method: 'single', rows: [{ costCentreId: team.centre._id, pct: 100, amount: 100_00 }] },
    };
    const rejected = await Bill.create({ ...base, number: 'KB-2026-0101', status: 'rejected' });
    const approved = await Bill.create({ ...base, number: 'KB-2026-0102', status: 'awaiting_finance' });
    const action = (id: unknown, name: string, cookie: string, json?: unknown) =>
      billActionRoute(
        req(`/api/bills/${id}/${name}`, { method: 'POST', cookie, json }),
        ctx({ id: String(id), action: name }),
      );
    const other = await cookieFor(await makeUser(['requester']));
    const financeCookie = await cookieFor(team.admin);

    expect((await action(rejected._id, 'reopen', other)).status).toBe(404);
    expect((await action(rejected._id, 'copy', requesterCookie)).status).toBe(200);
    expect((await action(rejected._id, 'reopen', requesterCookie)).status).toBe(200);
    const edit = {
      invoiceNo: 'I-2',
      invoiceDate: '2026-12-01',
      amounts: { base: 100_00, cgst: 0, sgst: 0, igst: 0, total: 100_00 },
      categoryId: String(team.category._id),
      billedTo: 'kido',
      split: { method: 'single', rows: [{ costCentreId: String(team.centre._id) }] },
      reason: 'Invoice number',
    };
    expect((await action(approved._id, 'finance-edit', requesterCookie, edit)).status).toBe(403);
    expect((await action(approved._id, 'finance-edit', financeCookie, { ...edit, reason: '' })).status).toBe(
      400,
    );
    expect((await action(approved._id, 'finance-edit', financeCookie, edit)).status).toBe(200);

    // The requester fills in their vendor's form over HTTP; Finance's TDS stays out of their reach.
    const { PUT: vendorPut, GET: vendorGet } = await import('@/app/api/vendors/[id]/route');
    const vreq = (cookie: string, json?: unknown) =>
      req(`/api/vendors/${vendor._id}`, { method: json ? 'PUT' : 'GET', cookie, json });
    expect((await vendorGet(vreq(requesterCookie), ctx({ id: String(vendor._id) }))).status).toBe(200);
    expect((await vendorGet(vreq(other), ctx({ id: String(vendor._id) }))).status).toBe(404);
    const put = await vendorPut(
      vreq(requesterCookie, {
        legalName: 'V Traders',
        city: 'Pune',
        tdsRates: [{ categoryId: null, section: '194J', rate: 10 }],
      }),
      ctx({ id: String(vendor._id) }),
    );
    expect(put.status).toBe(200);
    expect(await put.json()).toMatchObject({
      legalName: 'V Traders',
      city: 'Pune',
      tdsRates: [],
      status: 'to_verify',
    });
  });

  it('keeps Zoho booking to Finance, and the daily UTR job to the scheduler’s secret', async () => {
    const book = (cookie: string) =>
      paymentsPostRoute(
        req('/api/payments/zoho-book', { method: 'POST', cookie, json: { runDate: '2026-12-24' } }),
        ctx({ action: 'zoho-book' }),
      );
    expect((await book(requesterCookie)).status).toBe(403);
    expect(
      (
        await paymentsPostRoute(
          req('/api/payments/zoho-utr', { method: 'POST', cookie: requesterCookie, json: {} }),
          ctx({ action: 'zoho-utr' }),
        )
      ).status,
    ).toBe(403);
    // Nothing in the bank file yet: nothing to book.
    expect(await (await book(await cookieFor(team.admin))).json()).toEqual({ booked: [], held: [] });

    const saved = process.env.JOB_SECRET;
    const secret = 'a-test-job-secret-that-is-long-enough-123';
    const job = (auth?: string) =>
      utrJobRoute(
        new NextRequest(`${URL_BASE}/api/jobs/zoho-utr`, {
          method: 'POST',
          headers: auth ? { authorization: auth } : {},
        }),
      );
    try {
      process.env.JOB_SECRET = '';
      expect((await job(`Bearer ${secret}`)).status).toBe(403);
      process.env.JOB_SECRET = secret;
      expect((await job()).status).toBe(403);
      expect((await job('Bearer wrong')).status).toBe(403);
      expect((await job(requesterCookie)).status).toBe(403);
      const ok = await job(`Bearer ${secret}`);
      expect(ok.status).toBe(200);
      expect(await ok.json()).toEqual({ checked: 0, paid: 0, noUtr: 0, partly: 0, failed: 0 });
    } finally {
      if (saved === undefined) delete process.env.JOB_SECRET;
      else process.env.JOB_SECRET = saved;
    }
  });

  it('returns field errors for bad input', async () => {
    const res = await createBillRoute(
      req('/api/bills', { method: 'POST', cookie: requesterCookie, json: { invoiceDate: 'not a date' } }),
      noParams,
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.details.fields.invoiceDate).toMatch(/valid date/);
  });

  it('returns 400 for a non-JSON body', async () => {
    const res = await createBillRoute(
      req('/api/bills', { method: 'POST', cookie: requesterCookie, body: 'nope' }),
      noParams,
    );
    expect(res.status).toBe(400);
  });

  it('keeps admin and finance pages to their roles', async () => {
    expect(
      (
        await addMasterRoute(
          req('/api/masters/centres', {
            method: 'POST',
            cookie: requesterCookie,
            json: { code: 'X', name: 'X' },
          }),
          ctx({ kind: 'centres' }),
        )
      ).status,
    ).toBe(403);
    expect((await peopleRoute(req('/api/people', { cookie: requesterCookie }), noParams)).status).toBe(403);
    expect(
      (await paymentsRoute(req('/api/payments/run', { cookie: requesterCookie }), ctx({ action: 'run' })))
        .status,
    ).toBe(403);
    const adminCookie = await cookieFor(team.admin);
    expect(
      (
        await addMasterRoute(
          req('/api/masters/centres', {
            method: 'POST',
            cookie: adminCookie,
            json: { code: 'K-99', name: 'X' },
          }),
          ctx({ kind: 'centres' }),
        )
      ).status,
    ).toBe(200);
    // pickers are open to every signed-in person
    expect(
      (
        await mastersRoute(
          req('/api/masters/categories', { cookie: requesterCookie }),
          ctx({ kind: 'categories' }),
        )
      ).status,
    ).toBe(200);
    expect(
      (await mastersRoute(req('/api/masters/other', { cookie: requesterCookie }), ctx({ kind: 'other' })))
        .status,
    ).toBe(404);
    expect(
      (await peopleRoute(req('/api/people?role=approver_l1', { cookie: requesterCookie }), noParams)).status,
    ).toBe(200);
  });

  it('signs out by clearing the cookie', async () => {
    const res = await signOutRoute(req('/api/auth/signout', { method: 'POST' }));
    expect(res.status).toBe(303);
    expect(res.headers.get('set-cookie')).toMatch(/kp_session=;/);
  });

  it('explains when Google sign-in is not set up', async () => {
    process.env.GOOGLE_CLIENT_ID = '';
    const res = await googleStartRoute(req('/api/auth/google'));
    expect(res.headers.get('location')).toBe(`${URL_BASE}/signin?status=not_configured`);
  });

  it('starts Google sign-in with a state cookie', async () => {
    process.env.GOOGLE_CLIENT_ID = 'cid';
    process.env.GOOGLE_CLIENT_SECRET = 'secret';
    const res = await googleStartRoute(req('/api/auth/google'));
    expect(res.headers.get('location')).toMatch(/^https:\/\/accounts\.google\.com\//);
    expect(res.headers.get('set-cookie')).toMatch(/kp_oauth=.+HttpOnly/i);
  });

  it('sends Google back to the approved address the person used, never a forged one', async () => {
    process.env.GOOGLE_CLIENT_ID = 'cid';
    process.env.GOOGLE_CLIENT_SECRET = 'secret';
    process.env.ALLOWED_ORIGINS = 'https://kp.example.dev';
    const backTo = async (host: string) => {
      const r = new NextRequest(`${URL_BASE}/api/auth/google`, {
        headers: { host, 'x-forwarded-proto': 'https' },
      });
      return new URL((await googleStartRoute(r)).headers.get('location')!).searchParams.get('redirect_uri');
    };
    expect(await backTo('kp.example.dev')).toBe('https://kp.example.dev/api/auth/callback/google');
    expect(await backTo('evil.example')).toBe(`${URL_BASE}/api/auth/callback/google`);
    process.env.ALLOWED_ORIGINS = '';
  });
});
