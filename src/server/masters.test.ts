import { CostCategory, CostCentre } from '@/models/Masters';
import { resetTestDb, startTestDb, stopTestDb } from '../../tests/db';
import { actorOf, makeUser } from '../../tests/factories';
import { importMastersCsv, listMasters, saveMaster } from './masters';
import type { Actor } from './context';

describe('masters service', () => {
  let admin: Actor;
  beforeAll(startTestDb);
  afterAll(stopTestDb);
  beforeEach(async () => {
    await resetTestDb();
    admin = actorOf(await makeUser(['admin']));
  });

  it('adds and updates a cost centre, upper-casing the code', async () => {
    const c = await saveMaster(admin, 'centre', { code: 'kor-01', name: 'Koramangala' });
    expect(c.code).toBe('KOR-01');
    const u = await saveMaster(admin, 'centre', { code: 'KOR-01', name: 'Koramangala East', status: 'archived' }, String(c._id));
    expect(u.name).toBe('Koramangala East');
    expect(await listMasters('centre', { activeOnly: true })).toHaveLength(0);
  });

  it('refuses duplicate codes', async () => {
    await saveMaster(admin, 'category', { code: 'CAT-01', name: 'Rent' });
    await expect(saveMaster(admin, 'category', { code: 'cat-01', name: 'Other' })).rejects.toThrow(/already/);
  });

  it('validates input', async () => {
    await expect(saveMaster(admin, 'centre', { code: 'bad code!', name: '' })).rejects.toThrow();
  });

  it('imports centres from CSV, upserting by code', async () => {
    await saveMaster(admin, 'centre', { code: 'HO', name: 'Old name' });
    const csv = '﻿code*,name*,type,status\nHO,Head Office,Head office,Active\nBLR-R,Bangalore Region,Region,\nKOR,Koramangala,,archived\n';
    const r = await importMastersCsv(admin, 'centre', csv);
    expect(r).toEqual({ added: 2, updated: 1, errors: [] });
    const ho = await CostCentre.findOne({ code: 'HO' }).lean();
    expect(ho).toMatchObject({ name: 'Head Office', type: 'head_office' });
    expect((await CostCentre.findOne({ code: 'KOR' }).lean())?.status).toBe('archived');
  });

  it('saves nothing when any row is invalid', async () => {
    const r = await importMastersCsv(admin, 'centre', 'code,name\nA,One\n,Missing code\nA,Dup\n');
    expect(r.errors.map((e) => e.row)).toEqual([3, 4]);
    expect(await CostCentre.countDocuments()).toBe(0);
  });

  it('needs code and name columns', async () => {
    await expect(importMastersCsv(admin, 'category', 'id,title\n1,x')).rejects.toThrow(/code/);
  });

  it('imports categories with Zoho account and capex type', async () => {
    const r = await importMastersCsv(admin, 'category', 'Code,Name,Type,Zoho Books Account\nCAT-09,Furniture,Capex,Furniture & Fixtures\n');
    expect(r.added).toBe(1);
    const [cat] = await listMasters('category');
    expect(cat).toMatchObject({ type: 'capital', zohoAccount: 'Furniture & Fixtures' });
  });

  it('imports category descriptions, and keeps them when the column is left out', async () => {
    await importMastersCsv(admin, 'category', 'code,name,description\nRM,Repairs,"AC servicing, plumbing"\n');
    expect((await listMasters('category'))[0]).toMatchObject({ description: 'AC servicing, plumbing' });
    await importMastersCsv(admin, 'category', 'code,name\nRM,Repairs and maintenance\n');
    expect((await listMasters('category'))[0]).toMatchObject({ name: 'Repairs and maintenance', description: 'AC servicing, plumbing' });
  });

  it('keeps the saved type and status when those columns are left out, and defaults new rows', async () => {
    await saveMaster(admin, 'category', { code: 'FF', name: 'Furniture', type: 'capital', status: 'archived' });
    await importMastersCsv(admin, 'category', 'code,name\nFF,Furniture and fixtures\nNEW,New one\n');
    const [ff, added] = await Promise.all(['FF', 'NEW'].map((code) => CostCategory.findOne({ code }).lean()));
    expect(ff).toMatchObject({ name: 'Furniture and fixtures', type: 'capital', status: 'archived' });
    expect(added).toMatchObject({ type: 'operating', status: 'active', zohoAccount: '', description: '' });
  });

  it('imports other Zoho names for a category, split on semicolons', async () => {
    await importMastersCsv(admin, 'category', 'code,name,zoho_account,other_zoho_names\nTEL,Telephone,Telephone & Internet Charges,"Telephone and Internet Charges; Mobile ;"\n');
    expect((await listMasters('category'))[0]).toMatchObject({ otherZohoNames: ['Telephone and Internet Charges', 'Mobile'] });
    const saved = await saveMaster(admin, 'category', { code: 'X', name: 'X', otherZohoNames: 'A\nB\nA' });
    expect(saved.otherZohoNames).toEqual(['A', 'B']);
  });

  it('limits a category description to 300 characters', async () => {
    await expect(saveMaster(admin, 'category', { code: 'X', name: 'X', description: 'a'.repeat(301) })).rejects.toThrow(/300/);
  });
});
