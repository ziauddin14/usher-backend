// Fixed monthly atiya of a donor (Usher management, 2 Dec 2026): naqd rupees or a jins item and
// quantity, on a day of each month. Each month it is due (from the day the zimmedar wrote it on) is
// open until it is received: a tick at a meeting, or any wusooli from the donor in that month. The
// money itself is written as wusooli on the atiyat screen, as always, so totals are never doubled.
import { escapeRegex } from '../../lib/scope.js';
import { karachiDate, monthOf } from '../../lib/time.js';
import { Donor, type DonorDoc } from '../../models/donor.js';

/** What the open months need of a donor's fixed atiya (a stored one, or a plain object). */
interface Fixed {
  plan: { day: number };
  since: string;
  active: boolean;
  stoppedOn?: string | null;
  received?: { month: string }[] | null;
}

const nextMonth = (m: string) => {
  const [y, mo] = m.split('-').map(Number) as [number, number];
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
};

/**
 * The months due by `today` and not received, oldest first (at most the last 12). A month is due
 * on its day, from the date the fixed atiya was written until it was stopped.
 */
export function fixedOpenMonths(fixed: Fixed, today: string): string[] {
  const got = new Set((fixed.received ?? []).map((r) => r.month));
  const day = String(fixed.plan.day).padStart(2, '0');
  const out: string[] = [];
  for (let m = monthOf(fixed.since); m <= monthOf(today); m = nextMonth(m)) {
    const due = `${m}-${day}`;
    if (due < fixed.since || due > today) continue;
    if (!fixed.active && fixed.stoppedOn && due >= fixed.stoppedOn) continue;
    if (!got.has(m)) out.push(m);
  }
  return out.slice(-12);
}

/** The donor list's view of it; null when the donor has none or it was stopped. */
export function fixedView(fixed: DonorDoc['fixed'], today: string = karachiDate()) {
  if (!fixed?.active) return null;
  const p = fixed.plan;
  const month = monthOf(today);
  return {
    kind: p.kind,
    amount: p.amount ?? null,
    item: p.item ?? null,
    qty: p.qty ?? null,
    unit: p.unit ?? null,
    day: p.day,
    since: fixed.since,
    /** Months due and not received (the current one once its day has come). */
    open: fixedOpenMonths(fixed, today),
    /** This month's was received. */
    receivedThisMonth: (fixed.received ?? []).some((r) => r.month === month),
  };
}

/** A unit's fixed donors: how many, naqd per month, and this month's received / still open. */
export async function fixedSummary(unitPath: string, today: string = karachiDate()) {
  const donors = await Donor.find({
    unitPath: { $regex: `^${escapeRegex(unitPath)}(/|$)` },
    isActive: true,
    'fixed.active': true,
  })
    .select('fixed')
    .lean();
  const month = monthOf(today);
  let naqdMonthly = 0;
  let jins = 0;
  let received = 0;
  let open = 0;
  for (const d of donors) {
    const f = d.fixed!;
    if (f.plan.kind === 'naqd') naqdMonthly += f.plan.amount ?? 0;
    else jins += 1;
    if ((f.received ?? []).some((r) => r.month === month)) received += 1;
    else if (fixedOpenMonths(f, today).includes(month)) open += 1;
  }
  return { donors: donors.length, naqdMonthly, jinsDonors: jins, received, open, month };
}
