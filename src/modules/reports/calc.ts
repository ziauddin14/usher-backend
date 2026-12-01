// Pure report calculations (data model "Calculations"). No database access here.

export interface AtiyatEntry {
  type: 'niyyat' | 'wusooli';
  /** Absent on a wusooli entry from 13 Nov 2026 (no mad, CTO option A). */
  category?: string | null;
  /** gsb: a donor's gharelu sadqa box (Usher management, 1 Dec 2026). */
  kind: 'naqd' | 'jins' | 'gsb';
  amount: number;
  detail?: string | null;
  donorId?: string | { toHexString(): string } | null;
  newDonorName?: string | null;
}

export interface VisitInput {
  donors?: { oldMet?: number | null; newDonors?: unknown[] | null } | null;
  atiyat?: {
    entries?: AtiyatEntry[] | null;
    gsb?: { boxesOpened?: number | null; amount?: number | null } | null;
  } | null;
  ijtima?: { held: boolean; participants?: number | null } | null;
  mashwara?: { held: boolean; participants?: number | null } | null;
}

export interface JadwalInput {
  travel?: {
    mode: 'bike' | 'bus';
    meterStart?: number | null;
    meterEnd?: number | null;
    personalKm?: number | null;
    fare?: number | null;
  } | null;
  visits?: VisitInput[] | null;
}

export interface CategoryRule {
  id: string;
  rewardIncluded: boolean;
}

export interface DayTotals {
  villages: number;
  oldDonors: number;
  newDonors: number;
  niyyat: number;
  wusooli: number;
  rewardWusooli: number;
  excludedWusooli: number;
  gsbBoxes: number;
  gsbAmount: number;
  ijtimas: number;
  ijtimaParticipants: number;
  mashwaras: number;
  /** Km of the jadwal: meter end − meter start − personal km. */
  km: number;
  /** Km of personal travel the zimmedar wrote at the end of the day. */
  personalKm: number;
  fare: number;
}

const n = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

const donorKey = (id: AtiyatEntry['donorId']) =>
  typeof id === 'string' ? id : (id?.toHexString() ?? null);

/**
 * Atiyat of one visit: niyyat never counts in wusooli; GSB counts in wusooli and reward. A wusooli
 * entry without a mad (CTO 13 Nov 2026, option A — until the reward work): its naqd counts in the
 * reward, its jins value does not. An entry with a mad keeps the category rule. Since 1 Dec 2026 the
 * GSB is written per donor: one box per donor, however many lines; a Gaon's boxes of an older day
 * (atiyat.gsb) are added as they were.
 */
export function visitAtiyatTotals(atiyat: VisitInput['atiyat'], categories: CategoryRule[]) {
  const included = new Set(categories.filter((c) => c.rewardIncluded).map((c) => c.id));
  let niyyat = 0;
  let wusooli = 0;
  let rewardWusooli = 0;
  let gsbAmount = n(atiyat?.gsb?.amount);
  const boxOwners = new Set<string>();
  for (const e of atiyat?.entries ?? []) {
    if (e.type === 'niyyat') {
      niyyat += n(e.amount);
    } else if (e.kind === 'gsb') {
      gsbAmount += n(e.amount);
      boxOwners.add(donorKey(e.donorId) ?? `new:${e.newDonorName ?? ''}`);
    } else {
      wusooli += n(e.amount);
      if (e.category ? included.has(e.category) : e.kind === 'naqd') rewardWusooli += n(e.amount);
    }
  }
  return {
    niyyat,
    wusooli: wusooli + gsbAmount,
    rewardWusooli: rewardWusooli + gsbAmount,
    gsbBoxes: n(atiyat?.gsb?.boxesOpened) + boxOwners.size,
    gsbAmount,
  };
}

/** Day totals written on submit (data model `DayTotals`). */
export function computeDayTotals(jadwal: JadwalInput, categories: CategoryRule[]): DayTotals {
  const totals: DayTotals = {
    villages: 0,
    oldDonors: 0,
    newDonors: 0,
    niyyat: 0,
    wusooli: 0,
    rewardWusooli: 0,
    excludedWusooli: 0,
    gsbBoxes: 0,
    gsbAmount: 0,
    ijtimas: 0,
    ijtimaParticipants: 0,
    mashwaras: 0,
    km: 0,
    personalKm: 0,
    fare: 0,
  };
  for (const visit of jadwal.visits ?? []) {
    totals.villages += 1;
    totals.oldDonors += n(visit.donors?.oldMet);
    totals.newDonors += visit.donors?.newDonors?.length ?? 0;
    const a = visitAtiyatTotals(visit.atiyat, categories);
    totals.niyyat += a.niyyat;
    totals.wusooli += a.wusooli;
    totals.rewardWusooli += a.rewardWusooli;
    totals.gsbBoxes += a.gsbBoxes;
    totals.gsbAmount += a.gsbAmount;
    if (visit.ijtima?.held) {
      totals.ijtimas += 1;
      totals.ijtimaParticipants += n(visit.ijtima.participants);
    }
    if (visit.mashwara?.held) totals.mashwaras += 1;
  }
  totals.excludedWusooli = totals.wusooli - totals.rewardWusooli;

  const travel = jadwal.travel;
  if (
    travel?.mode === 'bike' &&
    typeof travel.meterStart === 'number' &&
    typeof travel.meterEnd === 'number'
  ) {
    const meterKm = Math.max(0, travel.meterEnd - travel.meterStart);
    // Personal travel inside the reading is left out of the jadwal's km (Usher management, 27 Nov 2026).
    totals.personalKm = Math.min(meterKm, n(travel.personalKm));
    totals.km = meterKm - totals.personalKm;
  }
  if (travel?.mode === 'bus') totals.fare = n(travel.fare);
  return totals;
}
