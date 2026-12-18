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

  it('adds and updates a cost centre, taking the company from the code', async () => {
    const c = await saveMaster(admin, 'centre', { code: 'k-01', name: 'ABB Bangalore' });
    expect(c).toMatchObject({ code: 'K-01', company: 'kido', nameKey: 'abbbangalore' });
    const u = await saveMaster(admin, 'centre', { code: 'K-01', name: 'ABB Bengaluru', status: 'archived' }, String(c._id));
    expect(u).toMatchObject({ name: 'ABB Bengaluru', nameKey: 'abbbengaluru' });
    expect(await listMasters('centre', { activeOnly: true })).toHaveLength(0);
  });

  it('identifies cost centres by name, not code', async () => {
    await saveMaster(admin, 'centre', { code: 'A-24', name: 'Wipro GE' });
    // Another centre may reuse a code, or have none, but not a name.
    await saveMaster(admin, 'centre', { code: 'A-24', name: 'Zoho Apricot' });
    await saveMaster(admin, 'centre', { name: 'Navi Tech', company: 'Kid-O' });
    await expect(saveMaster(admin, 'centre', { code: 'A-99', name: '  wipro  ge ' })).rejects.toThrow(/already a cost centre called Wipro GE/);
    await expect(saveMaster(admin, 'centre', { name: 'Somewhere' })).rejects.toThrow(/Kid-O Education or Amelio Early Education/);
  });

  it('refuses duplicate category codes', async () => {
    await saveMaster(admin, 'category', { code: 'CAT-01', name: 'Rent' });
    await expect(saveMaster(admin, 'category', { code: 'cat-01', name: 'Other' })).rejects.toThrow(/already/);
  });

  it('validates input', async () => {
    await expect(saveMaster(admin, 'centre', { code: 'bad code!', name: '' })).rejects.toThrow();
  });

  it('imports centres matched on name, so codes can change', async () => {
    await saveMaster(admin, 'centre', { code: 'A-24', name: 'Wipro GE' });
    await saveMaster(admin, 'centre', { code: 'A-25', name: 'Amelio Corporate', type: 'head_office' });
    const csv = '\uFEFFcode,name*,company,type,status\nA-24,Zoho Apricot,,,\nA-26,Wipro GE,,,\nA-27,AMELIO corporate,Amelio,Head office,Active\n,CUMI,Kid-O,,archived\n';
    const r = await importMastersCsv(admin, 'centre', csv);
    expect(r).toEqual({ added: 2, updated: 2, errors: [] });
    const byName = Object.fromEntries((await CostCentre.find({}).lean()).map((c) => [c.name, [c.code, c.company, c.type, c.status]]));
    expect(byName).toEqual({
      'Zoho Apricot': ['A-24', 'amelio', 'centre', 'active'],
      'Wipro GE': ['A-26', 'amelio', 'centre', 'active'],
      'AMELIO corporate': ['A-27', 'amelio', 'head_office', 'active'],
      CUMI: ['', 'kido', 'centre', 'archived'],
    });
  });

  it('imports Zoho names for centres, and keeps them when the column is left out', async () => {
    await importMastersCsv(admin, 'centre', 'name,code,zoho_name\nABB Bangalore,K-01,ABB (Kido)\nWTC Brigade,K-25,\n');
    const get = async (name: string) => (await CostCentre.findOne({ name }).lean())?.zohoName;
    expect([await get('ABB Bangalore'), await get('WTC Brigade')]).toEqual(['ABB (Kido)', '']);
    await importMastersCsv(admin, 'centre', 'name,code,status\nABB Bangalore,K-01,active\n');
    expect(await get('ABB Bangalore')).toBe('ABB (Kido)');
    const c = await saveMaster(admin, 'centre', { name: 'Sartorius', code: 'A-17', zohoName: ' Sartorious ' });
    expect(c.zohoName).toBe('Sartorious');
  });

  it('updates only the columns a file gives: a name and Zoho name file keeps codes and companies', async () => {
    await saveMaster(admin, 'centre', { name: 'GE BE', code: 'A-11', type: 'centre' });
    const r = await importMastersCsv(admin, 'centre', 'name,zoho_name\nge be,GE\n');
    expect(r).toEqual({ added: 0, updated: 1, errors: [] });
    // Matched on name regardless of case; the file's spelling is kept.
    expect(await CostCentre.findOne({ nameKey: 'gebe' }).lean()).toMatchObject({ name: 'ge be', code: 'A-11', company: 'amelio', zohoName: 'GE' });
    // A new centre still needs its company.
    const bad = await importMastersCsv(admin, 'centre', 'name,zoho_name\nGE BE,GE\nBrand New,\n');
    expect(bad.errors).toEqual([{ row: 3, message: expect.stringMatching(/Say which company/) }]);
    // Editing without a company or code keeps the saved company.
    const c = await CostCentre.findOne({ nameKey: 'gebe' }).lean();
    const edited = await saveMaster(admin, 'centre', { name: 'GE BE', code: '', zohoName: 'GE' }, String(c!._id));
    expect(edited).toMatchObject({ company: 'amelio', code: '' });
  });

  it('saves nothing when any row is invalid', async () => {
    const r = await importMastersCsv(admin, 'centre', 'code,name\nK-1,One\nK-2,\nK-3,one\nX-4,Four\n');
    expect(r.errors.map((e) => e.row)).toEqual([3, 4, 5]);
    expect(r.errors[1].message).toMatch(/One appears more than once|one appears more than once/);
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
