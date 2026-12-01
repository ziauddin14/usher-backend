// Donors and their wusooli by category (Usher management, 1 Dec 2026). Counted from the donor lists
// of the scope and the submitted days of the period; a donor without a category is in the last row.
import type ExcelJS from 'exceljs';
import type { Types } from 'mongoose';
import { escapeRegex } from '../../lib/scope.js';
import { getDonorCategories } from '../../lib/settings.js';
import { villageNameKey } from '../../lib/text.js';
import { Donor } from '../../models/donor.js';
import { Jadwal } from '../../models/jadwal.js';

export interface DonorCategoryRow {
  /** null: not entered. */
  id: string | null;
  labelUr: string;
  labelRoman: string;
  /** Donors on the Gaon lists now. */
  donors: number;
  /** Donors who gave something in the period. */
  payers: number;
  naqd: number;
  /** Value of jins and animals, where written. */
  jinsValue: number;
  gsb: number;
}

const UNKNOWN = { id: null, labelUr: 'شعبہ درج نہیں', labelRoman: 'Shoba darj nahi' };

/** Who gave: an old donor, or a new donor of the visit by name. */
export interface DonorRef {
  donorId?: Types.ObjectId;
  villageId: Types.ObjectId;
  newDonorName?: string;
}

/** Each ref's donor (one key per person) and category, from the Gaon's donor list as it is now. */
export async function categoriesOf(
  refs: DonorRef[],
): Promise<(r: DonorRef) => { key: string; category: string | null }> {
  const fresh = refs.filter((r) => !r.donorId && r.newDonorName);
  const donors = await Donor.find({
    $or: [
      { _id: { $in: refs.flatMap((r) => (r.donorId ? [r.donorId] : [])) } },
      {
        villageId: { $in: fresh.map((r) => r.villageId) },
        nameKey: { $in: fresh.map((r) => villageNameKey(r.newDonorName!)) },
      },
    ],
  })
    .select('villageId nameKey category')
    .lean();
  const byId = new Map(donors.map((d) => [String(d._id), d]));
  const byName = new Map(donors.map((d) => [`${String(d.villageId)}|${d.nameKey}`, d]));
  return (r) => {
    const name = r.newDonorName
      ? `${String(r.villageId)}|${villageNameKey(r.newDonorName)}`
      : String(r.villageId);
    const d = r.donorId ? byId.get(String(r.donorId)) : byName.get(name);
    return {
      // A new donor later met as an old donor is the same person.
      key: d ? String(d._id) : r.donorId ? String(r.donorId) : name,
      category: d?.category ?? null,
    };
  };
}

export async function donorCategoryReport(
  unitPath: string,
  from: string,
  to: string,
): Promise<DonorCategoryRow[]> {
  const inUnit = { unitPath: { $regex: `^${escapeRegex(unitPath)}(/|$)` } };
  const [defs, counts, sums] = await Promise.all([
    getDonorCategories(),
    Donor.aggregate<{ _id: string | null; n: number }>([
      { $match: { ...inUnit, isActive: true } },
      { $group: { _id: { $ifNull: ['$category', null] }, n: { $sum: 1 } } },
    ]),
    Jadwal.aggregate<{
      _id: DonorRef;
      naqd: number;
      jinsValue: number;
      gsb: number;
      written: (string | null)[];
    }>([
      { $match: { ...inUnit, status: 'submitted', date: { $gte: from, $lte: to } } },
      { $unwind: '$visits' },
      { $unwind: '$visits.atiyat.entries' },
      {
        $match: {
          'visits.atiyat.entries.type': 'wusooli',
          'visits.atiyat.entries.category': { $exists: false },
        },
      },
      {
        $project: {
          e: '$visits.atiyat.entries',
          villageId: '$visits.villageId',
          fresh: {
            $first: {
              $filter: {
                input: { $ifNull: ['$visits.donors.newDonors', []] },
                cond: { $eq: ['$$this.name', '$visits.atiyat.entries.newDonorName'] },
              },
            },
          },
        },
      },
      {
        $group: {
          _id: {
            donorId: '$e.donorId',
            villageId: '$villageId',
            newDonorName: '$e.newDonorName',
          },
          naqd: { $sum: { $cond: [{ $eq: ['$e.kind', 'naqd'] }, '$e.amount', 0] } },
          jinsValue: { $sum: { $cond: [{ $eq: ['$e.kind', 'jins'] }, '$e.amount', 0] } },
          gsb: { $sum: { $cond: [{ $eq: ['$e.kind', 'gsb'] }, '$e.amount', 0] } },
          written: { $addToSet: { $ifNull: ['$fresh.category', null] } },
        },
      },
    ]),
  ]);
  const of = await categoriesOf(sums.map((s) => s._id));
  const rows = new Map<string | null, DonorCategoryRow & { seen: Set<string> }>();
  for (const d of [...defs, UNKNOWN]) {
    rows.set(d.id, {
      id: d.id,
      labelUr: d.labelUr,
      labelRoman: d.labelRoman,
      donors: 0,
      payers: 0,
      naqd: 0,
      jinsValue: 0,
      gsb: 0,
      seen: new Set(),
    });
  }
  // A category no longer in the settings counts as not entered.
  const row = (id: string | null) => rows.get(id) ?? rows.get(null)!;
  for (const c of counts) row(c._id).donors += c.n;
  for (const s of sums) {
    const { key, category } = of(s._id);
    const r = row(category ?? s.written.find((w) => w) ?? null);
    // Wusooli written without a donor is money, not a person.
    if (s._id.donorId || s._id.newDonorName) r.seen.add(key);
    r.naqd += s.naqd;
    r.jinsValue += s.jinsValue;
    r.gsb += s.gsb;
  }
  return [...rows.values()].map(({ seen, ...r }) => ({ ...r, payers: seen.size }));
}

/** A "Donor shoba" sheet (Roman Urdu headers, like the dashboard). */
export function addDonorCategorySheet(wb: ExcelJS.Workbook, rows: DonorCategoryRow[]): void {
  const ws = wb.addWorksheet('Donor shoba', { views: [{ state: 'frozen', ySplit: 1 }] });
  const head = ws.addRow([
    'Shoba',
    'Kul donors',
    'Dene wale donors',
    'Naqd',
    'Jins / janwar qeemat',
    'Gharelu box',
  ]);
  head.font = { bold: true };
  head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFECEBFB' } };
  const keys = ['donors', 'payers', 'naqd', 'jinsValue', 'gsb'] as const;
  for (const r of rows) ws.addRow([r.labelRoman, ...keys.map((k) => r[k])]);
  ws.addRow(['Kul', ...keys.map((k) => rows.reduce((s, r) => s + r[k], 0))]).font = { bold: true };
  [34, 12, 16, 14, 20, 14].forEach((w, i) => (ws.getColumn(i + 1).width = w));
  for (let i = 2; i <= 6; i++) ws.getColumn(i).numFmt = '#,##0';
}
