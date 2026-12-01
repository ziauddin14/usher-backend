// GET /dash/export.xlsx — the dashboard tables as Excel (Roman Urdu headers, as on the screen)
// with a totals row. Data comes from the same service functions as the screens.
import ExcelJS from 'exceljs';
import { Types } from 'mongoose';
import type { AuthUser } from '../../lib/auth.js';
import { AppError } from '../../lib/errors.js';
import type { Kpis } from '../me/service.js';
import type { DashPeriod } from './schemas.js';
import { addTaskSheet, type TaskCounts } from '../reports/tasks.js';
import {
  addDonorWusooliSheet,
  type DonorWusooliRow,
  donorWusooli,
} from '../reports/donor-wusooli.js';
import {
  addDonorCategorySheet,
  type DonorCategoryRow,
  donorCategoryReport,
} from '../reports/donor-categories.js';
import {
  childrenTable,
  percent,
  type TodayStatus,
  unitTasks,
  zimmedarDays,
  zimmedaranTable,
} from './service.js';

const TODAY_TEXT: Record<TodayStatus, string> = {
  jama: 'Jama',
  jari: 'Jari hai',
  nahi: 'Nahi aaya',
  rukhsat: 'Rukhsat',
  course: 'Course',
  qafila: 'Qafila',
  mashwara_full: 'Mashwara',
  mashwara_duty: 'Mashwara (sarkari duty)',
};

const DUTY_TEXT = { approved: 'Duty manzoor', rejected: 'Duty mustarad' } as const;

type Cell = string | number | null;

async function workbook(
  title: string,
  header: string[],
  rows: Cell[][],
  totals: Cell[],
  tasks?: TaskCounts,
  donors?: DonorWusooliRow[],
  categories?: DonorCategoryRow[],
) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Report', { views: [{ state: 'frozen', ySplit: 2 }] });
  ws.addRow([title]).font = { bold: true, size: 13 };
  const head = ws.addRow(header);
  head.font = { bold: true };
  head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFECEBFB' } };
  for (const r of rows) ws.addRow(r);
  ws.addRow(totals).font = { bold: true };
  ws.columns.forEach((c, i) => {
    c.width = i === 0 ? 26 : 14;
    c.numFmt = '#,##0';
  });
  if (tasks) addTaskSheet(wb, tasks);
  if (donors) addDonorWusooliSheet(wb, donors);
  if (categories) addDonorCategorySheet(wb, categories);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const sum = (rows: { kpis: Kpis }[], key: keyof Kpis) => rows.reduce((s, r) => s + r.kpis[key], 0);

/** File-name part of a period: its day, or "from_to" for a custom range. */
const span = (d: { period: string; date: string; from: string; to: string }) =>
  d.period === 'range' ? `${d.from}_${d.to}` : d.date;

export async function dashExport(
  caller: AuthUser,
  q: {
    view: 'children' | 'zimmedaran' | 'days';
    code?: string;
    userId?: string;
    period: DashPeriod;
    date?: string;
    from?: string;
    month?: string;
  },
): Promise<{ file: Buffer; name: string }> {
  if (q.view === 'days') {
    if (!q.userId) throw new AppError(400, 'VALIDATION_FAILED', 'userId is required');
    const d = await zimmedarDays(caller, q.userId, q.month);
    const submitted = d.days.filter((x) => x.totals);
    const kpi = (key: keyof Kpis) =>
      submitted.reduce((s, x) => s + Number((x.totals as Partial<Kpis> | null)?.[key] ?? 0), 0);
    const file = await workbook(
      `${d.user.name} · Ajeer ${d.user.ajeerCode} · ${d.month}`,
      [
        'Tareekh',
        'Status',
        'Qism',
        'Sarkari duty',
        'Gaon',
        'Naye donors',
        'Purane',
        'Niyyat',
        'Wusooli (kul)',
        'Reward wali',
        'KM',
        'Zaati KM',
        'Kiraya',
      ],
      d.days.map((x) => {
        const t = (x.totals ?? {}) as Partial<Kpis>;
        return [
          x.date,
          x.status === 'submitted' ? 'Jama' : 'Jari hai',
          x.entryType,
          // Same rule as the screen and print: only a submitted full-day mashwara has a duty state.
          x.entryType === 'mashwara_full' && x.status === 'submitted'
            ? x.dutyApproval
              ? DUTY_TEXT[x.dutyApproval]
              : 'Duty faisla baqi'
            : '',
          x.villages.join(', '),
          t.newDonors ?? null,
          t.oldDonors ?? null,
          t.niyyat ?? null,
          t.wusooli ?? null,
          t.rewardWusooli ?? null,
          t.km ?? null,
          t.personalKm ?? null,
          t.fare ?? null,
        ];
      }),
      [
        'Kul',
        `${submitted.length} din`,
        '',
        '',
        '',
        kpi('newDonors'),
        kpi('oldDonors'),
        kpi('niyyat'),
        kpi('wusooli'),
        kpi('rewardWusooli'),
        kpi('km'),
        kpi('personalKm'),
        kpi('fare'),
      ],
      undefined,
      await donorWusooli(
        { userId: new Types.ObjectId(d.user.id) },
        `${d.month}-01`,
        `${d.month}-31`,
      ),
    );
    return { file, name: `UsherDesk-${d.user.ajeerCode}-${d.month}.xlsx` };
  }

  if (!q.code) throw new AppError(400, 'VALIDATION_FAILED', 'code is required');
  if (q.view === 'zimmedaran') {
    const t = await zimmedaranTable(caller, q.code, q.period, q.date, q.from);
    const file = await workbook(
      `${t.unit.name} — Zimmedaran · ${t.from} – ${t.to}`,
      [
        'Zimmedar',
        'Ajeer code',
        'Unit',
        'Aaj',
        'Gaon',
        'Naye donors',
        'Purane',
        'Niyyat',
        'Wusooli (kul)',
        'Reward wali',
        '6-mah avg',
        'Reward status',
      ],
      t.rows.map((r) => [
        r.name,
        r.ajeerCodeFull ?? r.ajeerCode,
        r.unitCode,
        TODAY_TEXT[r.today],
        r.kpis.villages,
        r.kpis.newDonors,
        r.kpis.oldDonors,
        r.kpis.niyyat,
        r.kpis.wusooli,
        r.kpis.rewardWusooli,
        r.avg,
        r.reward.kind === 'earned'
          ? `Rs ${r.reward.amount} ✓`
          : r.reward.kind === 'qareeb'
            ? 'Qareeb'
            : 'Peeche',
      ]),
      [
        'Kul',
        `${t.rows.length} zimmedaran`,
        '',
        '',
        sum(t.rows, 'villages'),
        sum(t.rows, 'newDonors'),
        sum(t.rows, 'oldDonors'),
        sum(t.rows, 'niyyat'),
        sum(t.rows, 'wusooli'),
        sum(t.rows, 'rewardWusooli'),
        '',
        '',
      ],
      await unitTasks(caller, q.code, q.period, q.date, q.from),
      await donorWusooli({ unitPath: t.unit.path }, t.from, t.to),
      await donorCategoryReport(t.unit.path, t.from, t.to),
    );
    return { file, name: `UsherDesk-${t.unit.code}-${t.period}-${span(t)}.xlsx` };
  }

  const c = await childrenTable(caller, q.code, q.period, q.date, q.from);
  const tiers = c.rows[0]?.onTrack.map((o) => o.amount) ?? [];
  // Jama · jari · not started, only for today itself (Usher management, 1 Dec 2026).
  const isToday = c.period === 'day' && c.date === c.today;
  const now = (t: { submitted: number; jari: number; nahi: number }) =>
    isToday ? [t.submitted, t.jari, t.nahi] : [];
  const file = await workbook(
    `${c.unit.name} — ${c.childLevel} · ${c.from} – ${c.to}`,
    [
      'Unit',
      'Zimmedaran',
      ...(isToday ? ['Aaj jama', 'Aaj jari', 'Aaj shuru nahi'] : []),
      'Jadwal jama % (aaj)',
      'Field activity % (aaj)',
      'Gaon visits',
      'Naye donors',
      'Wusooli (kul)',
      'Reward wali',
      ...tiers.map((a) => `Rs ${a} wale`),
    ],
    c.rows.map((r) => [
      r.unit.name,
      r.zimmedaran,
      ...now(r.today),
      r.today.submittedPct,
      r.today.fieldPct,
      r.kpis.villages,
      r.kpis.newDonors,
      r.kpis.wusooli,
      r.kpis.rewardWusooli,
      ...r.onTrack.map((o) => o.count),
    ]),
    [
      'Kul',
      c.rows.reduce((s, r) => s + r.zimmedaran, 0),
      ...now({
        submitted: c.rows.reduce((s, r) => s + r.today.submitted, 0),
        jari: c.rows.reduce((s, r) => s + r.today.jari, 0),
        nahi: c.rows.reduce((s, r) => s + r.today.nahi, 0),
      }),
      percent(
        c.rows.reduce((s, r) => s + r.today.submitted, 0),
        c.rows.reduce((s, r) => s + r.zimmedaran, 0),
      ),
      percent(
        c.rows.reduce((s, r) => s + r.today.field, 0),
        c.rows.reduce((s, r) => s + r.zimmedaran, 0),
      ),
      sum(c.rows, 'villages'),
      sum(c.rows, 'newDonors'),
      sum(c.rows, 'wusooli'),
      sum(c.rows, 'rewardWusooli'),
      ...tiers.map((_, i) => c.rows.reduce((s, r) => s + (r.onTrack[i]?.count ?? 0), 0)),
    ],
    await unitTasks(caller, q.code, q.period, q.date, q.from),
    undefined,
    await donorCategoryReport(c.unit.path, c.from, c.to),
  );
  return { file, name: `UsherDesk-${c.unit.code}-${c.period}-${span(c)}.xlsx` };
}
