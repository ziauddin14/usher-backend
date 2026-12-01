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
import { seedDemo } from '../../seed/seed.js';
import { donorWusooli } from '../reports/donor-wusooli.js';

// Usher management, 1 Dec 2026: the gharelu sadqa box and the animal are written per donor; a niyyat
// has its full date and is reminded the day before and on the day. Invented data.
const app = createApp();
const today = karachiDate();
const yesterday = addDays(today, -1);
const tomorrow = addDays(today, 1);
let arif: string; // 9090412
let villageId: string;
let donorA: string;
let donorB: string;

const as = (cookie: string) => ({
  get: (url: string) => request(app).get(`/api/v1${url}`).set('Cookie', cookie),
  post: (url: string, body: object = {}) =>
    request(app).post(`/api/v1${url}`).set('Cookie', cookie).send(body),
  put: (url: string, body: object) =>
    request(app).put(`/api/v1${url}`).set('Cookie', cookie).send(body),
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

const niyyat = (donorId: string, due: object) => ({
  type: 'niyyat',
  niyyatType: 'ushr',
  kind: 'jins',
  amount: 0,
  detail: 'گندم',
  qty: 3,
  unit: 'من',
  donorId,
  ...due,
});
const box = (donorId: string, amount: number) => ({
  type: 'wusooli',
  kind: 'gsb',
  amount,
  donorId,
});

beforeAll(async () => {
  await seedDemo({ reset: true });
  await Promise.all([Donor.deleteMany({}), Jadwal.deleteMany({}), Pledge.deleteMany({})]);
  arif = await loginCookie(app, '9090412');
  const me = await User.findOne({ ajeerCode: '9090412' }).lean();
  const v = await Village.findOne({ assignedTo: me!._id }).lean();
  villageId = String(v!._id);
  const [a, b] = await Donor.create(
    ['ڈونر الف', 'ڈونر ب'].map((name, i) => ({
      villageId: v!._id,
      unitPath: v!.unitPath,
      name,
      nameKey: name,
      mobile: `0300222222${i}`,
      addedOn: '2026-01-01',
      source: { kind: 'import' as const, file: 'donors.csv', at: new Date() },
      meetings: 0,
      isActive: true,
    })),
  );
  donorA = String(a!._id);
  donorB = String(b!._id);
});

describe('niyyat with its full date', () => {
  it('the month follows the date; a wrong date is refused; the pledge keeps the date', async () => {
    const { id, base } = await dayWithVisit(yesterday);
    await as(arif)
      .put(`${base}/atiyat`, { entries: [niyyat(donorA, { dueDate: '2026-02-30' })] })
      .expect(400);
    await as(arif)
      .put(`${base}/atiyat`, { entries: [niyyat(donorA, {})] })
      .expect(400);
    await as(arif)
      .put(`${base}/atiyat`, {
        entries: [
          niyyat(donorA, { dueDate: tomorrow }),
          niyyat(donorB, { dueDate: today }),
          niyyat(donorB, { dueDate: addDays(today, 2) }),
          niyyat(donorB, { dueMonth: today.slice(0, 7) }), // an older client: the month only
        ],
      })
      .expect(200);
    await as(arif).post(`/jadwals/${id}/submit`, { meterEnd: 110 }).expect(200);
    const list = await Pledge.find().sort({ entry: 1 }).lean();
    expect(list[0]).toMatchObject({ dueDate: tomorrow, dueMonth: tomorrow.slice(0, 7) });
    expect(list[3]!.dueDate).toBeUndefined();
  });

  it('reminded the day before and on the day, to the zimmedar who holds the Gaon', async () => {
    const r = await as(arif).get('/me/reminders').expect(200);
    expect(r.body.reminders).toEqual([
      expect.objectContaining({ when: 'today', donor: 'ڈونر ب', item: 'گندم', qty: 3 }),
      expect.objectContaining({ when: 'tomorrow', donor: 'ڈونر الف' }),
    ]);
    expect(JSON.stringify(r.body)).not.toMatch(/03\d{9}/);
    const me = await User.findOne({ ajeerCode: '9090412' }).lean();
    const other = await User.findOne({
      role: 'zimmedar',
      unitPath: me!.unitPath,
      _id: { $ne: me!._id },
    }).lean();
    const cookie = await loginCookie(app, other!.ajeerCode);
    expect((await as(cookie).get('/me/reminders').expect(200)).body.reminders).toEqual([]);
    // The Gaon moves: the new holder is reminded.
    await Village.updateOne({ _id: villageId }, { assignedTo: other!._id });
    expect((await as(cookie).get('/me/reminders')).body.reminders).toHaveLength(2);
    expect((await as(arif).get('/me/reminders')).body.reminders).toHaveLength(0);
    await Village.updateOne({ _id: villageId }, { assignedTo: me!._id });
  });
});

describe('gharelu sadqa box and animal per donor', () => {
  it('a box is a wusooli of a donor, with an amount; an animal is a jins wusooli', async () => {
    const { id, base } = await dayWithVisit();
    const bad = (entry: object) =>
      as(arif)
        .put(`${base}/atiyat`, { entries: [entry] })
        .expect(400);
    await bad({ type: 'wusooli', kind: 'gsb', amount: 500 }); // no donor
    await bad(box(donorA, 0));
    await bad({ ...niyyat(donorA, { dueDate: tomorrow }), kind: 'gsb', amount: 5 });
    await bad({ type: 'wusooli', kind: 'naqd', amount: 5, donorId: donorA, material: 'janwar' });

    await as(arif)
      .put(`${base}/atiyat`, {
        entries: [
          box(donorB, 700),
          box(donorB, 100), // the same donor's box again: still one box
          box(donorA, 1400),
          { type: 'wusooli', kind: 'naqd', amount: 1000, donorId: donorA },
          {
            type: 'wusooli',
            kind: 'jins',
            material: 'janwar',
            detail: 'بکرا',
            qty: 1,
            unit: 'عدد',
            amount: 30000,
            donorId: donorA,
          },
        ],
      })
      .expect(200);
    const res = await as(arif).post(`/jadwals/${id}/submit`, { meterEnd: 110 }).expect(200);
    expect(res.body.jadwal.totals).toMatchObject({
      wusooli: 33_200,
      rewardWusooli: 3_200, // naqd + boxes; the animal's value does not count
      gsbBoxes: 2,
      gsbAmount: 2_200,
    });
  });

  it('a box alone never closes the donor’s niyyat; other wusooli does', async () => {
    expect(await Pledge.countDocuments({ donorId: donorB, status: 'open' })).toBe(3);
    expect(await Pledge.countDocuments({ donorId: donorA, status: 'open' })).toBe(0);
    expect((await Donor.findById(donorB).lean())!.lastWusooli).toBeUndefined();
    expect((await Donor.findById(donorA).lean())!.lastWusooli).toMatchObject({ naqd: 1000 });
  });

  it('the donor sheet has the box per donor; naqd is not mixed with it', async () => {
    const me = await User.findOne({ ajeerCode: '9090412' }).lean();
    const rows = await donorWusooli({ userId: me!._id }, today, today);
    const gsb = rows.filter((r) => r.gsb > 0).map((r) => [r.donor, r.gsb, r.naqd, r.jins]);
    expect(gsb).toEqual(
      expect.arrayContaining([
        ['ڈونر ب', 700, 0, ''],
        ['ڈونر الف', 1400, 0, ''],
      ]),
    );
    expect(rows.find((r) => r.jins)).toMatchObject({ jins: '1 عدد بکرا', gsb: 0 });
  });
});
