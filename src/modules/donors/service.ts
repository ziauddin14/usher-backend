// Donors of a Gaon (CTO 12 Nov 2026): the zimmedar sees his Gaon's old donors with the last
// meeting and its tasks, ticks the ones he met (with what he did), and on submitting the day those
// meetings are recorded and the day's new donors join the Gaon's list from the next day on.
import { type AnyBulkWriteOperation, type QueryFilter, Types } from 'mongoose';
import { audit } from '../../lib/audit.js';
import type { AuthUser } from '../../lib/auth.js';
import { connectDb } from '../../lib/db.js';
import { AppError } from '../../lib/errors.js';
import { assertInScope } from '../../lib/scope.js';
import { getDonorCategories } from '../../lib/settings.js';
import { villageNameKey } from '../../lib/text.js';
import { karachiDate, monthOf } from '../../lib/time.js';
import { Donor, type DonorDoc } from '../../models/donor.js';
import type { JadwalDoc } from '../../models/jadwal.js';
import { Village } from '../../models/village.js';
import { infoOf } from '../villages/info.js';
import { findUsableVillage } from '../villages/service.js';
import { openPledgesOf, recordDonorWusooli, recordPledges } from './pledges.js';
import { fixedView } from './fixed.js';

/**
 * Old donors of a Gaon on `date`: every imported donor, and a donor a zimmedar added on an earlier
 * day (a new donor counts from the next day on).
 */
const oldOn = (villageId: Types.ObjectId, date: string): QueryFilter<DonorDoc> => ({
  villageId,
  isActive: true,
  $or: [{ 'source.kind': 'import' }, { addedOn: { $lt: date } }],
});

/**
 * GET /villages/:id/donors?date= — the Gaon (with its local zimmedar) and its old donors for the
 * zimmedar the Gaon is assigned to. `isNew`: added by a zimmedar and not met since.
 */
export async function villageDonors(user: AuthUser, villageId: string, date?: string) {
  await connectDb();
  const usable = await findUsableVillage(user, villageId);
  if (!usable) throw new AppError(404, 'NOT_FOUND', 'Village not found');
  const village = await Village.findById(usable._id)
    .select('name localZimmedar crops cropsOther location')
    .lean();
  const [donors, pledges] = await Promise.all([
    Donor.find(oldOn(usable._id, date ?? karachiDate()))
      .select('name mobile acres category note source.kind meetings lastMet lastWusooli fixed')
      .sort({ nameKey: 1 })
      .lean(),
    openPledgesOf(usable._id),
  ]);
  return {
    village: {
      id: String(usable._id),
      name: village!.name,
      // Local zimmedar, crops and location (CTO 17 Nov 2026); an empty one he may fill once.
      ...infoOf(village!),
    },
    donors: donors.map((d) => ({
      id: String(d._id),
      name: d.name,
      mobile: d.mobile ?? null,
      acres: d.acres ?? null,
      category: d.category ?? null,
      note: d.note?.text ?? null,
      isNew: d.source.kind === 'zimmedar' && d.meetings === 0,
      // Fixed monthly atiya and its open months (2 Dec 2026); null when none.
      fixed: fixedView(d.fixed, date ?? karachiDate()),
      // Open niyyat of the donor, oldest month first (CTO 13 Nov 2026).
      openPledges: (pledges.get(String(d._id)) ?? []).map((p) => ({
        id: String(p._id),
        niyyatType: p.niyyatType,
        kind: p.kind,
        amount: p.amount,
        item: p.item ?? null,
        qty: p.qty ?? null,
        unit: p.unit ?? null,
        dueMonth: p.dueMonth,
        dueDate: p.dueDate ?? null,
        date: p.date,
      })),
      // The latest wusooli from the donor (CTO 16 Nov 2026).
      lastWusooli: d.lastWusooli
        ? {
            date: d.lastWusooli.date,
            naqd: d.lastWusooli.naqd,
            jins: d.lastWusooli.jins ?? [],
          }
        : null,
      lastMet: d.lastMet
        ? {
            date: d.lastMet.date,
            note: d.lastMet.note ?? null,
            tasks: (d.lastMet.tasks ?? []).map((t) => ({
              id: t.id,
              ...(t.count !== null && t.count !== undefined ? { count: t.count } : {}),
              ...(t.parts?.length ? { parts: t.parts } : {}),
            })),
          }
        : null,
    })),
  };
}

/** The ticked old donors of a visit must be old donors of that Gaon on the jadwal's date. */
export async function checkMetDonors(
  villageId: Types.ObjectId,
  date: string,
  met: { donorId: string }[],
): Promise<void> {
  if (met.length === 0) return;
  const ids = met.map((m) => m.donorId);
  if (new Set(ids).size !== ids.length) {
    throw new AppError(400, 'VALIDATION_FAILED', 'A donor is listed twice', {
      reason: 'DONOR_TWICE',
    });
  }
  const found = await Donor.countDocuments({
    ...oldOn(villageId, date),
    _id: { $in: ids.map((id) => new Types.ObjectId(id)) },
  });
  if (found !== ids.length) {
    throw new AppError(400, 'VALIDATION_FAILED', 'Not an old donor of this Gaon', {
      reason: 'DONOR_NOT_IN_VILLAGE',
    });
  }
}

/** Every category sent must be in settings.donorCategories. */
export async function checkDonorCategories(
  list: { category?: string | undefined }[],
): Promise<void> {
  const sent = list.flatMap((d) => (d.category ? [d.category] : []));
  if (sent.length === 0) return;
  const known = new Set((await getDonorCategories()).map((c) => c.id));
  if (sent.some((c) => !known.has(c))) {
    throw new AppError(400, 'VALIDATION_FAILED', 'Unknown donor category', {
      reason: 'UNKNOWN_DONOR_CATEGORY',
    });
  }
}

/** Admin: the Gaon's donors with category and note, to correct them (1 Dec 2026). No mobiles. */
export async function donorsForAdmin(caller: AuthUser, villageId: string) {
  await connectDb();
  const village = await Village.findById(villageId).select('unitPath').lean();
  assertInScope(caller, village);
  const donors = await Donor.find({ villageId: village._id, isActive: true })
    .select('name acres category note')
    .sort({ nameKey: 1 })
    .lean();
  return donors.map((d) => ({
    id: String(d._id),
    name: d.name,
    acres: d.acres ?? null,
    category: d.category ?? null,
    note: d.note?.text ?? null,
  }));
}

/** Admin: change a donor's category or note (null clears). Audited. */
export async function updateDonor(
  caller: AuthUser,
  villageId: string,
  donorId: string,
  input: { category?: string | null | undefined; note?: string | null | undefined },
) {
  await connectDb();
  const donor = await Donor.findOne({ _id: donorId, villageId, isActive: true });
  assertInScope(caller, donor);
  await checkDonorCategories(input.category ? [{ category: input.category }] : []);
  const before = { category: donor.category ?? null, note: donor.note?.text ?? null };
  if (input.category !== undefined) donor.set('category', input.category ?? undefined);
  if (input.note !== undefined) {
    donor.set('note', input.note ? { text: input.note, date: karachiDate() } : undefined);
  }
  await donor.save();
  const after = { category: donor.category ?? null, note: donor.note?.text ?? null };
  await audit({
    action: 'DONOR_UPDATE',
    actorId: caller.id,
    actorAjeerCode: caller.ajeerCode,
    targetType: 'donor',
    targetId: donorId,
    unitPath: donor.unitPath,
    details: { name: donor.name, before, after },
  });
  return { id: donorId, ...after };
}

/**
 * After a jadwal is submitted: each ticked old donor gets this meeting (the latest one is kept),
 * and each new donor of the day joins its Gaon's list (from the next day; marked new until met).
 */
export async function recordDonorMeetings(
  jadwal: Pick<JadwalDoc, 'date' | 'userId' | 'visits'> & { _id: Types.ObjectId },
): Promise<void> {
  const writes: AnyBulkWriteOperation<DonorDoc>[] = [];
  // After the writes: a category is filled only while the donor has none (then only the Admin
  // changes it); a note replaces an older one, never a later one (1 Dec 2026).
  const fills: AnyBulkWriteOperation<DonorDoc>[] = [];
  const fill = (
    who: QueryFilter<DonorDoc>,
    d: { category?: string | null; note?: string | null },
  ) => {
    if (d.category) {
      fills.push({
        updateOne: {
          filter: { ...who, category: { $exists: false } },
          update: { $set: { category: d.category } },
        },
      });
    }
    if (d.note) {
      fills.push({
        updateOne: {
          filter: {
            ...who,
            $or: [{ note: { $exists: false } }, { 'note.date': { $lte: jadwal.date } }],
          },
          update: { $set: { note: { text: d.note, date: jadwal.date } } },
        },
      });
    }
  };
  // Fixed monthly atiya (2 Dec 2026): started / changed / stopped at a meeting or with a new donor;
  // this month's receipts land after it (a re-submitted day first drops what it wrote before).
  const receipts: AnyBulkWriteOperation<DonorDoc>[] = [];
  const month = monthOf(jadwal.date);
  const receipt = { month, date: jadwal.date, jadwalId: jadwal._id };
  await Donor.updateMany(
    { 'fixed.received.jadwalId': jadwal._id },
    { $pull: { 'fixed.received': { jadwalId: jadwal._id } } },
  );
  const villages = await Village.find({ _id: { $in: jadwal.visits.map((v) => v.villageId) } })
    .select('_id unitPath')
    .lean();
  const pathOf = new Map(villages.map((v) => [String(v._id), v.unitPath]));
  const now = new Date();
  for (const visit of jadwal.visits) {
    const d = visit.donors;
    if (!d) continue;
    for (const m of d.met ?? []) {
      // The met donor's note is about this meeting (2 Dec 2026): it stays with the meeting.
      fill({ _id: m.donorId }, { category: m.category ?? null });
      if (m.fixed) {
        fills.push({
          updateOne: {
            filter: { _id: m.donorId, 'fixed.active': true },
            update: { $set: { 'fixed.plan': m.fixed } },
          },
        });
        fills.push({
          updateOne: {
            filter: {
              _id: m.donorId,
              $or: [{ fixed: { $exists: false } }, { 'fixed.active': false }],
            },
            update: {
              $set: { 'fixed.plan': m.fixed, 'fixed.since': jadwal.date, 'fixed.active': true },
              $unset: { 'fixed.stoppedOn': '' },
            },
          },
        });
      }
      if (m.fixedStop) {
        fills.push({
          updateOne: {
            filter: { _id: m.donorId, 'fixed.active': true },
            update: { $set: { 'fixed.active': false, 'fixed.stoppedOn': jadwal.date } },
          },
        });
      }
      if (m.fixedReceived) {
        receipts.push({
          updateOne: {
            filter: { _id: m.donorId, fixed: { $exists: true }, 'fixed.received.month': { $ne: month } },
            update: { $push: { 'fixed.received': receipt } },
          },
        });
      }
      const lastMet = {
        date: jadwal.date,
        jadwalId: jadwal._id,
        ...(m.note ? { note: m.note } : {}),
        ...(m.tasks?.length ? { tasks: m.tasks } : {}),
      };
      // A later meeting is never replaced by an earlier (back-dated) one.
      writes.push({
        updateOne: {
          filter: {
            _id: m.donorId,
            $or: [{ lastMet: { $exists: false } }, { 'lastMet.date': { $lte: jadwal.date } }],
          },
          update: { $set: { lastMet }, $inc: { meetings: 1 } },
        },
      });
      writes.push({
        updateOne: {
          filter: { _id: m.donorId, 'lastMet.date': { $gt: jadwal.date } },
          update: { $inc: { meetings: 1 } },
        },
      });
    }
    const unitPath = pathOf.get(String(visit.villageId));
    if (!unitPath) continue;
    for (const n of d.newDonors ?? []) {
      const nameKey = villageNameKey(n.name);
      const who: QueryFilter<DonorDoc> = n.mobile
        ? { villageId: visit.villageId, mobile: n.mobile }
        : { villageId: visit.villageId, nameKey, mobile: { $exists: false } };
      fill(who, n);
      if (n.fixed) {
        fills.push({
          updateOne: {
            filter: { ...who, fixed: { $exists: false } },
            update: { $set: { fixed: { plan: n.fixed, since: jadwal.date, active: true } } },
          },
        });
      }
      writes.push({
        updateOne: {
          filter: who,
          update: {
            $setOnInsert: {
              villageId: visit.villageId,
              unitPath,
              name: n.name,
              nameKey,
              ...(n.mobile ? { mobile: n.mobile } : {}),
              ...(n.acres !== undefined && n.acres !== null ? { acres: n.acres } : {}),
              addedOn: jadwal.date,
              source: {
                kind: 'zimmedar',
                jadwalId: jadwal._id,
                byUserId: jadwal.userId,
                at: now,
              },
              meetings: 0,
              isActive: true,
            },
          },
          upsert: true,
        },
      });
    }
  }
  if (writes.length > 0) await Donor.bulkWrite(writes, { ordered: false });
  if (fills.length > 0) await Donor.bulkWrite(fills, { ordered: false });
  if (receipts.length > 0) await Donor.bulkWrite(receipts, { ordered: false });
  // Then the day's niyyat (a new donor's niyyat needs the donor just added) — CTO 13 Nov 2026.
  await recordPledges(jadwal, pathOf);
  // And the day's wusooli per donor (CTO 16 Nov 2026).
  await recordDonorWusooli(jadwal);
}
