// Niyyat per donor (CTO 13 Nov 2026): a niyyat written on the atiyat screen belongs to a donor —
// an old donor of the Gaon, or a new donor of the same visit — with عشر / عطیہ and the month it is
// expected. Saved as a pledge when the day is submitted; closed when the zimmedar meets the donor
// and ticks "وصول ہو گئی". Pledges are never deleted (a niyyat removed from a reopened day is
// marked cancelled).
import { type AnyBulkWriteOperation, type QueryFilter, Types } from 'mongoose';
import type { AuthUser } from '../../lib/auth.js';
import { connectDb } from '../../lib/db.js';
import { AppError } from '../../lib/errors.js';
import { districtPathOf } from '../../lib/scope.js';
import { villageNameKey } from '../../lib/text.js';
import { addDays, karachiDate } from '../../lib/time.js';
import { Donor } from '../../models/donor.js';
import type { JadwalDoc } from '../../models/jadwal.js';
import { Pledge, type PledgeDoc } from '../../models/pledge.js';
import { Village } from '../../models/village.js';
import { checkMetDonors } from './service.js';

interface NiyyatEntry {
  type: 'niyyat' | 'wusooli';
  category?: string | null | undefined;
  donorId?: string | Types.ObjectId | null | undefined;
  newDonorName?: string | null | undefined;
}

/** A niyyat per donor (not one with a mad, saved before 13 Nov 2026). */
const perDonor = (e: NiyyatEntry) => e.type === 'niyyat' && !e.category;
/** An entry that names its donor: a niyyat or (CTO 16 Nov 2026) a wusooli without a mad. */
const hasDonor = (e: NiyyatEntry) => !e.category;

/**
 * Atiyat step: the donor of each niyyat and each wusooli must be an old donor of the Gaon on that
 * day, or one of the new donors already saved on this visit's donors step.
 */
export async function checkNiyyatDonors(
  villageId: Types.ObjectId,
  date: string,
  entries: NiyyatEntry[],
  newDonorNames: string[],
): Promise<void> {
  const list = entries.filter(hasDonor);
  const ids = [...new Set(list.flatMap((e) => (e.donorId ? [String(e.donorId)] : [])))];
  await checkMetDonors(
    villageId,
    date,
    ids.map((donorId) => ({ donorId })),
  );
  const known = new Set(newDonorNames.map(villageNameKey));
  if (list.some((e) => e.newDonorName && !known.has(villageNameKey(e.newDonorName)))) {
    throw new AppError(400, 'VALIDATION_FAILED', 'Not a new donor of this visit', {
      reason: 'NEW_DONOR_UNKNOWN',
    });
  }
}

/** Donors step: the niyyat a met donor received must be open niyyat of that donor. */
export async function checkClosePledges(
  met: { donorId: string; closePledges?: string[] | undefined }[],
): Promise<void> {
  for (const m of met) {
    const ids = m.closePledges ?? [];
    if (ids.length === 0) continue;
    const found = await Pledge.countDocuments({
      _id: { $in: ids.map((id) => new Types.ObjectId(id)) },
      donorId: new Types.ObjectId(m.donorId),
      status: 'open',
    });
    if (found !== new Set(ids).size) {
      throw new AppError(400, 'VALIDATION_FAILED', 'Not an open niyyat of this donor', {
        reason: 'PLEDGE_NOT_OPEN',
      });
    }
  }
}

/**
 * After a jadwal is submitted (CTO 16 Nov 2026): each donor who gave wusooli gets it as the latest
 * wusooli, and the donor's niyyat still open from before that day close on their own ("wusool",
 * marked byWusooli). A later wusooli is never replaced by an earlier (back-dated) one. A gharelu
 * sadqa box alone is neither: it never closes a niyyat (Usher management, 1 Dec 2026).
 */
export async function recordDonorWusooli(
  jadwal: Pick<JadwalDoc, 'date' | 'visits'> & { _id: Types.ObjectId },
): Promise<void> {
  const byDonor = new Map<string, { naqd: number; jins: string[] }>();
  for (const visit of jadwal.visits) {
    for (const e of visit.atiyat?.entries ?? []) {
      if (e.type !== 'wusooli' || e.category || e.kind === 'gsb') continue;
      let donorId = e.donorId ? String(e.donorId) : null;
      if (!donorId && e.newDonorName) {
        const d = await Donor.findOne({
          villageId: visit.villageId,
          nameKey: villageNameKey(e.newDonorName),
        })
          .select('_id')
          .lean();
        donorId = d ? String(d._id) : null;
      }
      if (!donorId) continue;
      const sum = byDonor.get(donorId) ?? { naqd: 0, jins: [] };
      if (e.kind === 'naqd') sum.naqd += e.amount;
      else
        sum.jins.push(
          `${e.qty ?? ''} ${e.unit ?? ''} ${e.detail ?? ''}`.replace(/ +/g, ' ').trim(),
        );
      byDonor.set(donorId, sum);
    }
  }
  if (byDonor.size === 0) return;
  const ids = [...byDonor.keys()].map((id) => new Types.ObjectId(id));
  await Donor.bulkWrite(
    [...byDonor.entries()].map(([id, sum]) => ({
      updateOne: {
        filter: {
          _id: new Types.ObjectId(id),
          $or: [{ lastWusooli: { $exists: false } }, { 'lastWusooli.date': { $lte: jadwal.date } }],
        },
        update: {
          $set: {
            lastWusooli: {
              date: jadwal.date,
              jadwalId: jadwal._id,
              naqd: sum.naqd,
              ...(sum.jins.length ? { jins: sum.jins } : {}),
            },
          },
        },
      },
    })),
    { ordered: false },
  );
  // A wusooli from a fixed donor counts as that month's fixed atiya received (2 Dec 2026).
  const month = jadwal.date.slice(0, 7);
  await Donor.updateMany(
    { _id: { $in: ids }, 'fixed.active': true, 'fixed.received.month': { $ne: month } },
    {
      $push: {
        'fixed.received': { month, date: jadwal.date, jadwalId: jadwal._id, byWusooli: true },
      },
    },
  );
  await Pledge.updateMany(
    { donorId: { $in: ids }, status: 'open', date: { $lt: jadwal.date } },
    {
      $set: {
        status: 'received',
        received: { date: jadwal.date, jadwalId: jadwal._id, byWusooli: true },
      },
    },
  );
}

/**
 * After a jadwal is submitted (after the day's new donors were added): every niyyat per donor is
 * saved as a pledge (one per entry; a re-submit updates it), a niyyat no longer on the day is
 * cancelled, and the niyyat received today are closed.
 */
export async function recordPledges(
  jadwal: Pick<JadwalDoc, 'date' | 'userId' | 'visits'> & { _id: Types.ObjectId },
  unitPathOf: Map<string, string>,
): Promise<void> {
  const writes: AnyBulkWriteOperation<PledgeDoc>[] = [];
  const keep: { visitId: Types.ObjectId; entry: number }[] = [];
  for (const visit of jadwal.visits) {
    const unitPath = unitPathOf.get(String(visit.villageId));
    if (!unitPath) continue;
    const entries = visit.atiyat?.entries ?? [];
    for (let i = 0; i < entries.length; i += 1) {
      const e = entries[i]!;
      if (!perDonor(e) || !e.niyyatType || !e.dueMonth || e.kind === 'gsb') continue;
      let donorId = e.donorId ?? null;
      if (!donorId && e.newDonorName) {
        const d = await Donor.findOne({
          villageId: visit.villageId,
          nameKey: villageNameKey(e.newDonorName),
        })
          .select('_id')
          .lean();
        donorId = d?._id ?? null;
      }
      if (!donorId) continue;
      keep.push({ visitId: visit._id, entry: i });
      writes.push({
        updateOne: {
          filter: { jadwalId: jadwal._id, visitId: visit._id, entry: i },
          update: {
            $set: {
              donorId,
              villageId: visit.villageId,
              unitPath,
              userId: jadwal.userId,
              date: jadwal.date,
              niyyatType: e.niyyatType,
              kind: e.kind,
              amount: e.amount,
              dueMonth: e.dueMonth,
              ...(e.dueDate ? { dueDate: e.dueDate } : {}),
              ...(e.detail ? { item: e.detail } : {}),
              ...(typeof e.qty === 'number' ? { qty: e.qty } : {}),
              ...(e.unit ? { unit: e.unit } : {}),
            },
            ...(e.dueDate ? {} : { $unset: { dueDate: 1 } }),
            // A pledge received meanwhile stays received.
            $setOnInsert: { status: 'open' },
          },
          upsert: true,
        },
      });
    }
    for (const m of visit.donors?.met ?? []) {
      const ids = m.closePledges ?? [];
      if (ids.length === 0) continue;
      writes.push({
        updateMany: {
          filter: { _id: { $in: ids }, donorId: m.donorId, status: 'open' },
          update: {
            $set: { status: 'received', received: { date: jadwal.date, jadwalId: jadwal._id } },
          },
        },
      });
    }
  }
  if (writes.length > 0) await Pledge.bulkWrite(writes, { ordered: true });
  // A niyyat removed from a reopened and re-submitted day: cancelled, never deleted.
  const stale: QueryFilter<PledgeDoc> = {
    jadwalId: jadwal._id,
    status: 'open',
    ...(keep.length ? { $nor: keep.map((k) => ({ visitId: k.visitId, entry: k.entry })) } : {}),
  };
  await Pledge.updateMany(stale, { $set: { status: 'cancelled' } });
}

/** Open pledges of a Gaon's donors, by donor id (for the donor list). */
export async function openPledgesOf(villageId: Types.ObjectId) {
  const list = await Pledge.find({ villageId, status: 'open' })
    .select('donorId niyyatType kind amount item qty unit dueMonth dueDate date')
    .sort({ dueMonth: 1, dueDate: 1 })
    .lean();
  const by = new Map<string, typeof list>();
  for (const p of list) by.set(String(p.donorId), [...(by.get(String(p.donorId)) ?? []), p]);
  return by;
}

/**
 * Reminders (Usher management, 1 Dec 2026): the open niyyat due today or tomorrow in the Gaon the
 * zimmedar holds now — whoever wrote it, as on the Gaon's donor list. Niyyat with only a month have
 * none. Never a donor's mobile.
 */
export async function pledgeReminders(user: AuthUser) {
  await connectDb();
  const today = karachiDate();
  const tomorrow = addDays(today, 1);
  const villages = await Village.find({
    assignedTo: new Types.ObjectId(user.id),
    unitPath: districtPathOf(user.unitPath) ?? user.unitPath,
    status: { $in: ['approved', 'pending'] },
  })
    .select('name')
    .lean();
  const names = new Map(villages.map((v) => [String(v._id), v.name]));
  const due = await Pledge.find({
    villageId: { $in: villages.map((v) => v._id) },
    status: 'open',
    dueDate: { $in: [today, tomorrow] },
  })
    .select('donorId villageId niyyatType kind amount item qty unit dueDate')
    .sort({ dueDate: 1, villageId: 1 })
    .limit(200)
    .lean();
  const donors = new Map(
    (
      await Donor.find({ _id: { $in: due.map((p) => p.donorId) } })
        .select('name')
        .lean()
    ).map((d) => [String(d._id), d.name]),
  );
  return {
    today,
    reminders: due.map((p) => ({
      id: String(p._id),
      when: p.dueDate === today ? ('today' as const) : ('tomorrow' as const),
      village: names.get(String(p.villageId)) ?? '',
      donor: donors.get(String(p.donorId)) ?? '',
      niyyatType: p.niyyatType,
      kind: p.kind,
      amount: p.amount,
      item: p.item ?? null,
      qty: p.qty ?? null,
      unit: p.unit ?? null,
    })),
  };
}

export interface PledgeSums {
  count: number;
  naqd: number;
  /** Jins by item and unit (quantities added up). */
  jins: { item: string; unit: string; qty: number }[];
}

function sumsOf(
  list: {
    kind: string;
    amount: number;
    item?: string | null;
    unit?: string | null;
    qty?: number | null;
  }[],
): PledgeSums {
  const jins = new Map<string, { item: string; unit: string; qty: number }>();
  let naqd = 0;
  for (const p of list) {
    if (p.kind === 'naqd') naqd += p.amount;
    else {
      const key = `${p.item ?? ''}|${p.unit ?? ''}`;
      const j = jins.get(key) ?? { item: p.item ?? '', unit: p.unit ?? '', qty: 0 };
      j.qty += p.qty ?? 0;
      jins.set(key, j);
    }
  }
  return { count: list.length, naqd, jins: [...jins.values()].sort((a, b) => b.qty - a.qty) };
}

/**
 * Niyyat report of a user or a unit: what is open now (by type and by expected month), and what was
 * written and received in the period.
 */
export async function pledgeReport(
  scope: { userId: Types.ObjectId } | { unitPath: { $regex: string } },
  span: { from: string; to: string },
) {
  const fields = 'niyyatType kind amount item qty unit dueMonth date status received';
  const [open, made, received] = await Promise.all([
    Pledge.find({ ...scope, status: 'open' })
      .select(fields)
      .lean(),
    Pledge.find({
      ...scope,
      status: { $ne: 'cancelled' },
      date: { $gte: span.from, $lte: span.to },
    })
      .select(fields)
      .lean(),
    Pledge.find({
      ...scope,
      status: 'received',
      'received.date': { $gte: span.from, $lte: span.to },
    })
      .select(fields)
      .lean(),
  ]);
  const months = [...new Set(open.map((p) => p.dueMonth))].sort();
  return {
    ...span,
    open: {
      ...sumsOf(open),
      ushr: sumsOf(open.filter((p) => p.niyyatType === 'ushr')),
      atiya: sumsOf(open.filter((p) => p.niyyatType === 'atiya')),
      byMonth: months.map((m) => ({ month: m, ...sumsOf(open.filter((p) => p.dueMonth === m)) })),
    },
    made: sumsOf(made),
    received: sumsOf(received),
  };
}
