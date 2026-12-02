import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { loginCookie } from '../../../test/helpers.js';
import { createApp } from '../../index.js';
import { addDays, karachiDate } from '../../lib/time.js';
import { Donor } from '../../models/donor.js';
import { Jadwal } from '../../models/jadwal.js';
import { Pledge } from '../../models/pledge.js';
import { User } from '../../models/user.js';
import { Village } from '../../models/village.js';
import { fixedOpenMonths } from '../donors/fixed.js';
import { seedDemo } from '../../seed/seed.js';

// Usher management, 2 Dec 2026: with whom the jadwal ran, mashwara details, the meeting note and
// fixed monthly donors. Invented data.
const app = createApp();
const today = karachiDate();
let arif: string; // 9090412, Ghotki
let naeem: string; // 9050001, Khairpur
let villageId: string;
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

const bike = { entryType: 'amli', travel: { mode: 'bike', meterStart: 100 } };

async function dayWithVisit(date: string) {
  const day = await as(arif).post('/jadwals', { ...bike, date }).expect(201);
  const id = day.body.jadwal.id as string;
  const v = await as(arif).post(`/jadwals/${id}/visits`, { villageId }).expect(201);
  return { id, base: `/jadwals/${id}/visits/${v.body.jadwal.visits[0].id as string}` };
}

beforeAll(async () => {
  await seedDemo({ reset: true });
  await Promise.all([Donor.deleteMany({}), Jadwal.deleteMany({}), Pledge.deleteMany({})]);
  arif = await loginCookie(app, '9090412');
  naeem = await loginCookie(app, '9050001');
  const me = await User.findOne({ ajeerCode: '9090412' }).lean();
  const v = await Village.findOne({ assignedTo: me!._id }).lean();
  villageId = String(v!._id);
  const d = await Donor.create({
    villageId: v!._id,
    unitPath: v!.unitPath,
    name: 'پرانا ڈونر',
    nameKey: 'پرانا ڈونر',
    addedOn: '2026-01-01',
    source: { kind: 'import', file: 'donors.csv', at: new Date() },
    meetings: 0,
    isActive: true,
  });
  old = String(d._id);
});

describe('with whom the jadwal ran', () => {
  it('lists the nigran of his own District and Division only', async () => {
    const r = await as(arif).get('/me/companions').expect(200);
    expect(r.body).toEqual({
      district: [{ id: expect.any(String), name: 'عبد الرشید' }],
      division: [{ id: expect.any(String), name: 'غلام مصطفیٰ' }],
    });
    // Khairpur has no District nigran in the demo data.
    expect((await as(naeem).get('/me/companions').expect(200)).body.district).toEqual([]);
  });

  it('stores the nigran by name from the system; refuses someone else', async () => {
    const { district, division } = (await as(arif).get('/me/companions')).body as {
      district: { id: string }[];
      division: { id: string }[];
    };
    const date = addDays(today, -3);
    const pakistan = await User.findOne({ role: 'pakistan' }).lean();
    await as(arif)
      .post('/jadwals', { ...bike, date, companion: { kind: 'district', userId: division[0]!.id } })
      .expect(400);
    await as(arif)
      .post('/jadwals', {
        ...bike,
        date,
        companion: { kind: 'division', userId: String(pakistan!._id) },
      })
      .expect(400);
    await as(arif).post('/jadwals', { ...bike, date, companion: { kind: 'district' } }).expect(400);
    await as(arif)
      .post('/jadwals', { ...bike, date, companion: { kind: 'event', name: 'x', ajeerCode: 'ab' } })
      .expect(400);
    const r = await as(arif)
      .post('/jadwals', { ...bike, date, companion: { kind: 'district', userId: district[0]!.id } })
      .expect(201);
    expect(r.body.jadwal.companion).toEqual({
      kind: 'district',
      name: 'عبد الرشید',
      ajeerCode: null,
      zimmedari: null,
    });
    const id = r.body.jadwal.id as string;
    const p = await as(arif)
      .patch(`/jadwals/${id}`, {
        companion: { kind: 'tanzeemi', name: 'حافظ صاحب', zimmedari: 'تحصیل نگران' },
      })
      .expect(200);
    expect(p.body.jadwal.companion).toMatchObject({ kind: 'tanzeemi', zimmedari: 'تحصیل نگران' });
    // A District nigran not in the system: his name is written.
    const n = await as(naeem)
      .post('/jadwals', { ...bike, date, companion: { kind: 'district', name: 'نامعلوم نگران' } })
      .expect(201);
    expect(n.body.jadwal.companion.name).toBe('نامعلوم نگران');
  });
});

describe('mashwara details', () => {
  it('a full-day mashwara keeps whose, where and when, with minutes', async () => {
    const date = addDays(today, -1);
    const one = { with: 'rukn_shura', place: 'مدنی مرکز', from: '10:00', to: '12:30' };
    await as(arif)
      .post('/jadwals', { entryType: 'mashwara_full', date, mashwaras: [{ ...one, to: '09:00' }] })
      .expect(400);
    await as(arif)
      .post('/jadwals', {
        entryType: 'mashwara_full',
        date,
        mashwaras: [one, { ...one, with: 'district', from: '12:00', to: '13:00' }],
      })
      .expect(400);
    await as(arif)
      .post('/jadwals', { entryType: 'mashwara_full', date, mashwaras: [{ ...one, with: 'x' }] })
      .expect(400);
    const r = await as(arif)
      .post('/jadwals', {
        entryType: 'mashwara_full',
        date,
        mashwaras: [one, { ...one, with: 'district', from: '14:00', to: '15:15' }],
      })
      .expect(201);
    expect(r.body.jadwal.status).toBe('submitted');
    expect((r.body.jadwal.mashwaras as { minutes: number }[]).map((m) => m.minutes)).toEqual([150, 75]);
  });

  it('mashwaras during a jadwal: before, between or after the Gaon work', async () => {
    const id = String((await Jadwal.findOne({ date: addDays(today, -3), ajeerCode: '9090412' }).lean())!._id);
    const r = await as(arif)
      .patch(`/jadwals/${id}`, {
        mashwaras: [{ with: 'division', place: 'ڈسٹرکٹ آفس', from: '13:00', to: '14:00' }],
      })
      .expect(200);
    expect(r.body.jadwal.mashwaras).toEqual([
      { with: 'division', place: 'ڈسٹرکٹ آفس', from: '13:00', to: '14:00', minutes: 60 },
    ]);
    const cleared = await as(arif).patch(`/jadwals/${id}`, { mashwaras: [] }).expect(200);
    expect(cleared.body.jadwal.mashwaras).toEqual([]);
  });
});

describe('fixed monthly donors and the meeting note', () => {
  it('open months: from the day it was written, due on its day, until received', () => {
    const plan = { kind: 'naqd' as const, amount: 1000, day: 5 };
    expect(
      fixedOpenMonths({ plan, since: '2026-09-10', active: true, received: [] }, '2026-12-04'),
    ).toEqual(['2026-10', '2026-11']);
    expect(
      fixedOpenMonths(
        {
          plan,
          since: '2026-09-01',
          active: true,
          received: [{ month: '2026-10' }],
        },
        '2026-12-05',
      ),
    ).toEqual(['2026-09', '2026-11', '2026-12']);
    expect(
      fixedOpenMonths(
        { plan, since: '2026-09-01', active: false, stoppedOn: '2026-10-20', received: [] },
        '2026-12-05',
      ),
    ).toEqual(['2026-09', '2026-10']);
  });

  it('a new donor with fixed jins; an old donor fixed naqd, received today, meeting note', async () => {
    const date = addDays(today, -2);
    const { id, base } = await dayWithVisit(date);
    await as(arif)
      .put(`${base}/donors`, {
        oldMet: 0,
        newDonors: [{ name: 'ڈونر', fixed: { kind: 'jins', item: 'آٹا', qty: 20, unit: 'x', day: 31 } }],
      })
      .expect(400);
    await as(arif)
      .put(`${base}/donors`, {
        oldMet: 1,
        met: [{ donorId: old, fixed: { kind: 'naqd', amount: 500, day: 1 }, fixedStop: true }],
        newDonors: [],
      })
      .expect(400);
    await as(arif)
      .put(`${base}/donors`, {
        oldMet: 1,
        met: [
          {
            donorId: old,
            note: 'اگلے ہفتے بلایا ہے',
            fixed: { kind: 'naqd', amount: 2000, day: 1 },
            fixedReceived: true,
          },
        ],
        newDonors: [
          {
            name: 'آٹے والے',
            category: 'karobar',
            fixed: { kind: 'jins', item: 'آٹا', qty: 20, unit: 'کلو', day: 10 },
          },
        ],
      })
      .expect(200);
    await as(arif).post(`/jadwals/${id}/submit`, { meterEnd: 110 }).expect(200);

    const oldDonor = (await Donor.findById(old).lean())!;
    expect(oldDonor.note).toBeUndefined();
    expect(oldDonor.lastMet).toMatchObject({ date, note: 'اگلے ہفتے بلایا ہے' });
    expect(oldDonor.fixed).toMatchObject({
      plan: { kind: 'naqd', amount: 2000, day: 1 },
      since: date,
      active: true,
      received: [{ month: date.slice(0, 7), date }],
    });
    const atta = (await Donor.findOne({ name: 'آٹے والے' }).lean())!;
    expect(atta.fixed).toMatchObject({
      plan: { kind: 'jins', item: 'آٹا', qty: 20, unit: 'کلو', day: 10 },
      active: true,
    });

    const list = await as(arif).get(`/villages/${villageId}/donors`).expect(200);
    const view = (list.body.donors as { id: string }[]).find((d) => d.id === old);
    expect(view).toMatchObject({
      fixed: { kind: 'naqd', amount: 2000, day: 1, receivedThisMonth: date.slice(0, 7) === today.slice(0, 7) },
      lastMet: { note: 'اگلے ہفتے بلایا ہے' },
    });
  });

  it('a wusooli from a fixed donor counts as the month received; stop ends it', async () => {
    const atta = String((await Donor.findOne({ name: 'آٹے والے' }).lean())!._id);
    const { id, base } = await dayWithVisit(today);
    await as(arif)
      .put(`${base}/donors`, { oldMet: 1, met: [{ donorId: old, fixedStop: true }], newDonors: [] })
      .expect(200);
    await as(arif)
      .put(`${base}/atiyat`, {
        entries: [{ type: 'wusooli', kind: 'jins', amount: 0, detail: 'آٹا', qty: 20, unit: 'کلو', donorId: atta }],
      })
      .expect(200);
    await as(arif).post(`/jadwals/${id}/submit`, { meterEnd: 110 }).expect(200);
    const a = (await Donor.findById(atta).lean())!;
    expect(a.fixed!.received).toEqual([
      expect.objectContaining({ month: today.slice(0, 7), byWusooli: true }),
    ]);
    const o = (await Donor.findById(old).lean())!;
    expect(o.fixed).toMatchObject({ active: false, stoppedOn: today });
    const list = await as(arif).get(`/villages/${villageId}/donors`).expect(200);
    expect((list.body.donors as { id: string; fixed: unknown }[]).find((d) => d.id === old)!.fixed).toBeNull();
  });

  it('the dashboard counts fixed donors of the unit', async () => {
    const district = await User.findOne({ ajeerCode: '9040001' }).lean();
    const cookie = await loginCookie(app, '9040001');
    const r = await as(cookie)
      .get(`/dash/units/${district!.unitCode}/donor-categories?period=month`)
      .expect(200);
    expect(r.body.fixed).toMatchObject({ donors: 1, naqdMonthly: 0, jinsDonors: 1, received: 1 });
  });
});
