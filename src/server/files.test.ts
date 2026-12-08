import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { Bill } from '@/models/Bill';
import { resetTestDb, startTestDb, stopTestDb } from '../../tests/db';
import { actorOf, makeUser } from '../../tests/factories';
import { canOpenFile, cleanFileName, readFileFor, saveUpload, sniffType } from './files';
import { LocalStorage, setStorage } from './storage';

const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n');
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

describe('file uploads', () => {
  let dir: string;
  beforeAll(async () => {
    await startTestDb();
    dir = await mkdtemp(path.join(os.tmpdir(), 'kp-files-'));
    setStorage(new LocalStorage(dir));
  });
  afterAll(async () => {
    setStorage(null);
    await rm(dir, { recursive: true, force: true });
    await stopTestDb();
  });
  beforeEach(resetTestDb);

  it('sniffs real types, not names', () => {
    expect(sniffType(PDF, 'x.jpg')).toBe('pdf');
    expect(sniffType(PNG, 'x.pdf')).toBe('png');
    expect(sniffType(Buffer.from('MZ\x90\x00'), 'bill.pdf')).toBeNull();
    expect(sniffType(Buffer.from('From: a@b\nSubject: ok'), 'approval.eml')).toBe('eml');
    expect(sniffType(Buffer.from('code,name\n'), 'c.csv')).toBe('csv');
  });

  it('cleans file names', () => {
    expect(cleanFileName('..\\..\\etc/passwd')).toBe('passwd');
    expect(cleanFileName('Bill <Nov>.pdf')).toBe('Bill _Nov_.pdf');
  });

  it('saves and reads back a bill', async () => {
    const u = actorOf(await makeUser(['requester']));
    const saved = await saveUpload(u, { name: 'bill.pdf', data: PDF }, 'bill');
    expect(saved.contentType).toBe('application/pdf');
    const back = await readFileFor(u, saved.id);
    expect(back.data.equals(PDF)).toBe(true);
  });

  it('refuses wrong types, empty and oversized files', async () => {
    const u = actorOf(await makeUser(['requester']));
    await expect(saveUpload(u, { name: 'a.exe', data: Buffer.from('MZ') }, 'bill')).rejects.toThrow(/Upload a/);
    await expect(saveUpload(u, { name: 'a.pdf', data: Buffer.alloc(0) }, 'bill')).rejects.toThrow(/empty/);
    const big = Buffer.concat([PDF, Buffer.alloc(10 * 1024 * 1024)]);
    await expect(saveUpload(u, { name: 'a.pdf', data: big }, 'bill')).rejects.toThrow(/10 MB/);
    await expect(saveUpload(u, { name: 'a.eml', data: Buffer.from('From: x') }, 'bill')).rejects.toThrow();
  });

  it('only lets people open files they can see', async () => {
    const owner = await makeUser(['requester']);
    const other = actorOf(await makeUser(['requester']));
    const finance = actorOf(await makeUser(['finance']));
    const saved = await saveUpload(actorOf(owner), { name: 'b.pdf', data: PDF }, 'bill');
    expect(await canOpenFile(other, saved.id)).toBe(false);
    await expect(readFileFor(other, saved.id)).rejects.toThrow(/not found/i);

    await Bill.create({ number: 'KB-2026-0001', requesterId: owner._id, status: 'draft', billFileId: saved.id });
    expect(await canOpenFile(finance, saved.id)).toBe(false); // drafts are private
    await Bill.updateOne({ number: 'KB-2026-0001' }, { status: 'awaiting_finance' });
    expect(await canOpenFile(finance, saved.id)).toBe(true);
    expect(await canOpenFile(other, saved.id)).toBe(false);
  });

  it('refuses unsafe storage keys', async () => {
    const s = new LocalStorage(dir);
    await expect(s.get('../secret')).rejects.toThrow(/Unsafe/);
  });
});
