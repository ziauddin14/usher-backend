import ExcelJS from 'exceljs';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { loginCookie } from '../../../test/helpers.js';
import { createApp } from '../../index.js';
import { addDays, karachiDate } from '../../lib/time.js';
import { AuditLog } from '../../models/audit-log.js';
import { Donor } from '../../models/donor.js';
import { Jadwal } from '../../models/jadwal.js';
import { Pledge } from '../../models/pledge.js';
import { Unit } from '../../models/unit.js';
import { User } from '../../models/user.js';
import { Village } from '../../models/village.js';
import { seedDemo } from '../../seed/seed.js';

// Usher management, 1 Dec 2026: a donor has one main category and a note. Invented data.
const app = createApp();
const today = karachiDate();
const yesterday = addDays(today, -1);
let arif: string; // 9090412
let admin: string;
let villageId: string;
let districtCode: string;
let old: string;

const as = (cookie: string) => ({
  get: (url: string) => request(app).get(`/api/v1${url}`).set('Cookie', cookie),
  post: (url: string, body: object = {}) =>
    request(app).post(`/api/v1${url}`).set('Cookie', cookie).send(body),
  put: (url: string, body: object) =>
    request(app).put(`/api/v1${url}`).set('Cookie', cookie).send(body),
  patch: (url: string, body: object) =>
    request(app).patch(`/api/v1${url}`).set('Cookie', cookie).send(body),
});

async function dayWithVisit(date?: string) {
  const day = await as(arif)
    .post('/jadwals', {
      entryType: 'amli',
      travel: { mode: 'bike', meterStart: 100 },
      ...(date ? { date } : {}),
    })
    .expect(201);
  const id = day.body.jadwal.id as string;
  const v = await as(arif).post(`/jadwals/${id}/visits`, { villageId }).expect(201);
  return { id, base: `/jadwals/${id}/visits/${v.body.jadwal.visits[0].id as string}` };
}

const donors = async () =>
  Object.fromEntries(
    (await Donor.find().lean()).map((d) => [d.name, [d.category, d.note?.text, d.acres]]),
  );

beforeAll(async () => {
  await seedDemo({ reset: true });
  await Promise.all([Donor.deleteMany({}), Jadwal.deleteMany({}), Pledge.deleteMany({})]);
  arif = await loginCookie(app, '9090412');
  const adminUser = await User.findOne({ role: 'admin' }).lean();
  admin = await loginCookie(app, adminUser!.ajeerCode);
  const me = await User.findOne({ ajeerCode: '9090412' }).lean();
  const v = await Village.findOne({ assignedTo: me!._id }).lean();
  villageId = String(v!._id);
  districtCode = (await Unit.findOne({ path: v!.unitPath }).lean())!.code;
  const d = await Donor.create({
    villageId: v!._id,
    unitPath: v!.unitPath,
    name: 'پرانا ڈونر',
    nameKey: 'پرانا ڈونر',
    mobile: '03002222220',
    addedOn: '2026-01-01',
    source: { kind: 'import', file: 'donors.csv', at: new Date() },
    meetings: 0,
    isActive: true,
  });
  old = String(d._id);
});

describe('donor category and note', () => {
  it('meta lists seven categories, دیگر last; only زراعت asks the land', async () => {
    const { donorCategories } = (await as(arif).get('/meta').expect(200)).body as {
      donorCategories: { id: string; land?: boolean }[];
    };
    expect(donorCategories).toHaveLength(7);
    expect(donorCategories.at(-1)!.id).toBe('other');
    expect(donorCategories.filter((c) => c.land).map((c) => c.id)).toEqual(['ziraat']);
  });

  it('an unknown category is refused; category and note are kept on submit', async () => {
    const { id, base } = await dayWithVisit(yesterday);
    const save = (newDonors: object[], met: object[] = []) =>
      as(arif).put(`${base}/donors`, { oldMet: 0, met, newDonors });
    await save([{ name: 'ڈونر ایک', category: 'nope' }]).expect(400);
    await save([], [{ donorId: old, category: 'nope' }]).expect(400);
    await save([{ name: 'ڈونر ایک', note: 'x'.repeat(501) }]).expect(400);
    const saved = await save(
      [
        { name: 'ڈونر ایک', mobile: '03003333331', category: 'ziraat', acres: 12 },
        { name: 'ڈونر دو', category: 'karobar', note: '  بازار میں دکان  ' },
        { name: 'ڈونر تین', note: '   ' }, // an older client: no category
      ],
      [{ donorId: old, category: 'taleem', note: 'مدرسے والے' }],
    ).expect(200);
    expect(saved.body.visit.donors.newDonors[1]).toMatchObject({
      category: 'karobar',
      note: 'بازار میں دکان',
    });
    await as(arif)
      .put(`${base}/atiyat`, {
        entries: [
          { type: 'wusooli', kind: 'naqd', amount: 1000, donorId: old },
          { type: 'wusooli', kind: 'gsb', amount: 200, donorId: old },
          { type: 'wusooli', kind: 'naqd', amount: 500, newDonorName: 'ڈونر دو' },
          { type: 'wusooli', kind: 'naqd', amount: 70, newDonorName: 'ڈونر تین' },
        ],
      })
      .expect(200);
    await as(arif).post(`/jadwals/${id}/submit`, { meterEnd: 110 }).expect(200);
    // A met donor's note is about the meeting (2 Dec 2026): it stays with the meeting.
    expect(await donors()).toEqual({
      'پرانا ڈونر': ['taleem', undefined, undefined],
      'ڈونر ایک': ['ziraat', undefined, 12],
      'ڈونر دو': ['karobar', 'بازار میں دکان', undefined],
      'ڈونر تین': [undefined, undefined, undefined],
    });
    const list = await as(arif).get(`/villages/${villageId}/donors`).expect(200);
    expect((list.body.donors as { id: string }[]).find((d) => d.id === old)).toMatchObject({
      category: 'taleem',
      note: null,
      lastMet: { note: 'مدرسے والے' },
    });
  });

  it('category filled once by the zimmedar; the meeting note is the latest meeting', async () => {
    const three = String((await Donor.findOne({ name: 'ڈونر تین' }))!._id);
    const { id, base } = await dayWithVisit();
    await as(arif)
      .put(`${base}/donors`, {
        oldMet: 0,
        met: [
          { donorId: old, category: 'siyasat', note: 'نیا نوٹ' },
          { donorId: three, category: 'other' },
        ],
        newDonors: [],
      })
      .expect(200);
    await as(arif).post(`/jadwals/${id}/submit`, { meterEnd: 110 }).expect(200);
    const now = await donors();
    expect(now['پرانا ڈونر']).toEqual(['taleem', undefined, undefined]);
    expect((await Donor.findById(old).lean())!.lastMet!.note).toBe('نیا نوٹ');
    expect(now['ڈونر تین']![0]).toBe('other');
  });

  it('only the Admin changes it afterwards, audited, without mobiles', async () => {
    const url = `/villages/${villageId}/donors/${old}`;
    await as(arif).patch(url, { category: 'karobar' }).expect(403);
    await as(arif).get(`/villages/${villageId}/donor-list`).expect(403);
    await as(admin).patch(url, {}).expect(400);
    await as(admin).patch(url, { category: 'nope' }).expect(400);
    const other = await Village.findOne({ _id: { $ne: villageId } }).lean();
    await as(admin)
      .patch(`/villages/${String(other!._id)}/donors/${old}`, { category: 'karobar' })
      .expect(404);
    await as(admin).patch(url, { category: 'karobar', note: null }).expect(200);
    const list = await as(admin).get(`/villages/${villageId}/donor-list`).expect(200);
    expect((list.body.donors as { id: string }[]).find((d) => d.id === old)).toMatchObject({
      category: 'karobar',
      note: null,
    });
    expect(JSON.stringify(list.body)).not.toMatch(/03\d{9}/);
    expect((await AuditLog.findOne({ action: 'DONOR_UPDATE' }).lean())!.details).toMatchObject({
      before: { category: 'taleem', note: null },
      after: { category: 'karobar', note: null },
    });
  });

  it('the report and the Excel count donors and wusooli by category', async () => {
    const q = `period=range&from=${yesterday}&date=${today}`;
    await as(arif).get(`/dash/units/${districtCode}/donor-categories?${q}`).expect(403);
    const r = await as(admin).get(`/dash/units/${districtCode}/donor-categories?${q}`).expect(200);
    const rows = Object.fromEntries(
      (r.body.rows as Record<string, unknown>[]).map((x) => [String(x.id), x]),
    );
    expect(rows.karobar).toMatchObject({ donors: 2, payers: 2, naqd: 1500, gsb: 200 });
    expect(rows.other).toMatchObject({ donors: 1, payers: 1, naqd: 70 });
    expect(rows.ziraat).toMatchObject({ donors: 1, payers: 0, naqd: 0 });
    expect(rows.null).toMatchObject({ donors: 0, payers: 0, naqd: 0 });

    const x = await as(admin)
      .get(`/dash/export.xlsx?view=zimmedaran&code=${districtCode}&${q}`)
      .buffer()
      .parse((res, done) => {
        const parts: Buffer[] = [];
        res.on('data', (c: Buffer) => parts.push(c));
        res.on('end', () => done(null, Buffer.concat(parts)));
      })
      .expect(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(x.body as ArrayBuffer);
    const sheet = wb.getWorksheet('Donor shoba')!;
    expect(sheet.lastRow!.getCell(4).value).toBe(1570);
    expect(wb.getWorksheet('Donor wusooli')!.getRow(2).getCell(5).value).toBe('Karobar aur sanat');
  });

  it('the unit report needs the caller’s scope', async () => {
    await request(app).get(`/api/v1/dash/units/${districtCode}/donor-categories`).expect(401);
    const far = await User.findOne({
      role: 'district',
      unitPath: { $not: new RegExp(`^${(await Village.findById(villageId))!.unitPath}`) },
    }).lean();
    if (!far) return;
    const cookie = await loginCookie(app, far.ajeerCode);
    await as(cookie).get(`/dash/units/${districtCode}/donor-categories`).expect(404);
  });
});
