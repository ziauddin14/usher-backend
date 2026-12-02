import { z } from 'zod';
import { normalizeMobile } from '../../lib/mobile.js';
import { isDateString } from '../../lib/time.js';

const count = z.number().int().min(0).max(100_000);
/** Money = integer rupees. */
const rupees = z.number().int().min(0).max(100_000_000);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const objectId = z.string().regex(/^[a-f0-9]{24}$/i);

export const ENTRY_TYPES = ['amli', 'rukhsat', 'course', 'qafila', 'mashwara_full'] as const;

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'must be HH:MM');
const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/**
 * With whom the jadwal was run (Usher management, 2 Dec 2026). District / Division: the nigran
 * chosen from the system (userId), or a name when none is there. Event: name and ajeer code.
 * Tanzeemi: name and his zimmedari.
 */
export const companionInput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('tanha') }),
  z.object({
    kind: z.enum(['division', 'district']),
    userId: objectId.optional(),
    name: z.string().trim().min(1).max(80).optional(),
  }),
  z.object({
    kind: z.literal('event'),
    name: z.string().trim().min(1).max(80),
    ajeerCode: z.string().trim().regex(/^\d{1,10}(\/\d{1,3})?$/, 'digits, e.g. 12345 or 12345/1'),
  }),
  z.object({
    kind: z.literal('tanzeemi'),
    name: z.string().trim().min(1).max(80),
    zimmedari: z.string().trim().min(1).max(80),
  }),
]);
export type CompanionInput = z.infer<typeof companionInput>;

/** Mashwaras of the day: whose, where, from and to; minutes are worked out (2 Dec 2026). */
export const mashwarasInput = z
  .array(
    z
      .object({
        with: z.enum(['rukn_shura', 'nigran_majlis', 'division', 'district', 'tehsil']),
        place: z.string().trim().min(1).max(120),
        from: hhmm,
        to: hhmm,
      })
      .refine((m) => minutesOf(m.to) > minutesOf(m.from), {
        message: 'to must be after from',
        path: ['to'],
      })
      .transform((m) => ({ ...m, minutes: minutesOf(m.to) - minutesOf(m.from) })),
  )
  .max(6)
  .refine(
    (list) => {
      const s = [...list].sort((a, b) => a.from.localeCompare(b.from));
      return s.every((m, i) => i === 0 || minutesOf(m.from) >= minutesOf(s[i - 1]!.to));
    },
    { message: 'two mashwaras overlap' },
  );

const travelStart = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('bike'), meterStart: count.max(10_000_000) }),
  // Bus fare is written when the day ends (CTO 11 Nov 2026); an older client may still send it here.
  z.object({ mode: z.literal('bus'), fare: rupees.optional() }),
]);

export const createJadwalSchema = z
  .object({
    date: date.optional(),
    entryType: z.enum(ENTRY_TYPES),
    travel: travelStart.optional(),
    note: z.string().trim().max(500).optional(),
    /**
     * "HH:MM" Karachi time the day started, written for an earlier date (Usher management, 27 Nov
     * 2026); today's day always starts now.
     */
    startTime: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'must be HH:MM')
      .optional(),
    /** Amli: with whom (2 Dec 2026); an older client sends none. */
    companion: companionInput.optional(),
    /** mashwara_full: its details (2 Dec 2026); an older client sends none. */
    mashwaras: mashwarasInput.optional(),
  })
  .refine((b) => b.entryType !== 'amli' || b.travel, {
    message: 'travel is required for an amli jadwal',
    path: ['travel'],
  });

export const patchJadwalSchema = z.object({
  travel: travelStart.optional(),
  note: z.string().trim().max(500).optional(),
  companion: companionInput.optional(),
  /** Mashwaras during the jadwal (2 Dec 2026); the whole list each time. */
  mashwaras: mashwarasInput.optional(),
});

export const listJadwalsQuery = z.object({ from: date.optional(), to: date.optional() });

export const jadwalIdParams = z.object({ id: objectId });
export const visitParams = z.object({ id: objectId, visitId: objectId });

export const addVisitSchema = z.object({ villageId: objectId });

/** A ticked meeting task (checked against settings.donorTasks in the service). */
const taskInput = z.object({
  id: z.string().min(1).max(40),
  count: z.number().int().min(1).max(100_000).optional(),
  parts: z.array(z.string().min(1).max(40)).min(1).max(10).optional(),
});
export const tasksInput = z
  .array(taskInput)
  .max(20)
  .refine((t) => new Set(t.map((x) => x.id)).size === t.length, 'a task is listed twice');
export type TaskInput = z.infer<typeof taskInput>;

/** A donor's category (checked against settings.donorCategories) and note (1 Dec 2026). */
export const donorCategoryInput = z.string().regex(/^[a-z0-9_]{1,40}$/);
export const donorNoteInput = z.string().trim().max(500);
/** Fixed monthly atiya (2 Dec 2026): naqd rupees, or a jins item, quantity and unit. */
export const fixedInput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('naqd'), amount: rupees.min(1), day: z.number().int().min(1).max(28) }),
  z.object({
    kind: z.literal('jins'),
    item: z.string().trim().min(1).max(60),
    qty: z.number().gt(0).max(1_000_000),
    unit: z.string().trim().min(1).max(20),
    day: z.number().int().min(1).max(28),
  }),
]);

const donorExtra = {
  // An older client sends no category; the app asks it for every new donor.
  category: donorCategoryInput.optional(),
  note: donorNoteInput.optional().transform((v) => v || undefined),
};

export const donorsSchema = z.object({
  oldMet: count,
  oldTasks: tasksInput.optional(),
  /** Old donors of the Gaon's list met today (CTO 12 Nov 2026); oldMet becomes their number. */
  met: z
    .array(
      z.object({
        donorId: objectId,
        tasks: tasksInput.optional(),
        ...donorExtra,
        /** Open niyyat of this donor received today (CTO 13 Nov 2026). */
        closePledges: z.array(objectId).max(20).optional(),
        /** Fixed monthly atiya started or changed, stopped, or this month's received (2 Dec 2026). */
        fixed: fixedInput.optional(),
        fixedStop: z.literal(true).optional(),
        fixedReceived: z.literal(true).optional(),
      })
      .refine((m) => !(m.fixed && m.fixedStop), 'fixed and fixedStop together'),
    )
    .max(1000)
    .optional(),
  newDonors: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(80),
        mobile: z
          .string()
          .trim()
          .max(20)
          .optional()
          .transform((v, ctx) => {
            if (!v) return undefined;
            const m = normalizeMobile(v);
            if (!m) ctx.addIssue({ code: 'custom', message: 'invalid mobile (03XXXXXXXXX)' });
            return m ?? undefined;
          }),
        acres: z.number().min(0).max(100_000).optional(),
        ...donorExtra,
        fixed: fixedInput.optional(),
        tasks: tasksInput.optional(),
      }),
    )
    .max(50),
});

export const atiyatSchema = z
  .object({
    entries: z
      .array(
        z
          .object({
            type: z.enum(['niyyat', 'wusooli']),
            // Required for niyyat; a wusooli entry has none (CTO 13 Nov 2026, option A).
            category: z.string().min(1).max(40).optional(),
            // gsb = the donor's gharelu sadqa box (Usher management, 1 Dec 2026).
            kind: z.enum(['naqd', 'jins', 'gsb']),
            /** A jins wusooli that is an animal. */
            material: z.literal('janwar').optional(),
            // A jins item's value may be unknown (0).
            amount: rupees,
            detail: z.string().trim().max(120).optional(),
            qty: z.number().min(0).max(10_000_000).optional(),
            unit: z.string().trim().min(1).max(20).optional(),
            // Niyyat per donor (CTO 13 Nov 2026).
            niyyatType: z.enum(['ushr', 'atiya']).optional(),
            dueMonth: z
              .string()
              .regex(/^[0-9]{4}-(0[1-9]|1[0-2])$/)
              .optional(),
            /** The full date (1 Dec 2026); the month follows it. An older client sends the month only. */
            dueDate: z.string().refine(isDateString, 'must be a date').optional(),
            donorId: objectId.optional(),
            newDonorName: z.string().trim().min(1).max(80).optional(),
          })
          .transform((e) => (e.dueDate ? { ...e, dueMonth: e.dueDate.slice(0, 7) } : e)),
      )
      .max(100),
    gsb: z.object({ boxesOpened: count, amount: rupees }).optional(),
  })
  .refine((b) => b.entries.every((e) => e.kind === 'jins' || (!e.detail && !e.qty && !e.unit)), {
    message: 'detail, qty and unit are only for jins (in-kind) entries',
    path: ['entries'],
  })
  .refine(
    (b) =>
      b.entries.every(
        (e) =>
          e.type !== 'niyyat' ||
          e.category ||
          (e.niyyatType && e.dueMonth && (e.donorId ? !e.newDonorName : e.newDonorName)),
      ),
    {
      message: 'a niyyat needs its donor (one of donorId / newDonorName), type and month',
      path: ['entries'],
    },
  )
  .refine(
    (b) =>
      b.entries.every(
        (e) =>
          e.type === 'niyyat' ||
          (!e.niyyatType &&
            !e.dueMonth &&
            // Wusooli per donor (CTO 16 Nov 2026): one donor for each wusooli without a mad; an
            // entry with a mad (saved before 13 Nov 2026) has none.
            (e.category
              ? !e.donorId && !e.newDonorName
              : e.donorId
                ? !e.newDonorName
                : !!e.newDonorName)),
      ),
    {
      message:
        'a wusooli needs its donor (one of donorId / newDonorName); type and month are only for a niyyat',
      path: ['entries'],
    },
  )
  .refine((b) => b.entries.every((e) => e.kind === 'jins' || e.amount >= 1), {
    message: 'a naqd amount must be at least 1',
    path: ['entries'],
  })
  .refine(
    (b) => b.entries.every((e) => e.kind !== 'gsb' || (e.type === 'wusooli' && !e.category)),
    {
      message: 'a gharelu sadqa box is a wusooli of a donor',
      path: ['entries'],
    },
  )
  .refine(
    (b) =>
      b.entries.every(
        (e) => !e.material || (e.type === 'wusooli' && e.kind === 'jins' && !e.category),
      ),
    { message: 'janwar is a jins wusooli of a donor', path: ['entries'] },
  )
  .refine((b) => b.entries.every((e) => e.kind !== 'jins' || e.category || (e.detail && e.qty)), {
    message: 'a jins wusooli entry needs what (detail) and how much (qty)',
    path: ['entries'],
  });

export const ijtimaSchema = z
  .object({
    held: z.boolean(),
    // 'zamindar' is read as 'kisan' (the same ijtima, Usher management 18 Nov 2026).
    type: z
      .enum(['kisan', 'zamindar', 'tarbiyati_halqa'])
      .transform((t) => (t === 'zamindar' ? 'kisan' : t))
      .optional(),
    participants: count.optional(),
  })
  .refine((b) => !b.held || (b.type && b.participants && b.participants >= 1), {
    message: 'type and participants (≥ 1) are required when the ijtima was held',
    path: ['participants'],
  });

export const mashwaraSchema = z
  .object({
    held: z.boolean(),
    participants: count.optional(),
    note: z.string().trim().max(300).optional(),
  })
  .refine((b) => !b.held || (b.participants && b.participants >= 1), {
    message: 'participants (≥ 1) are required when the mashwara was held',
    path: ['participants'],
  });

export const submitSchema = z.object({
  meterEnd: count.max(10_000_000).optional(),
  /**
   * Bike days: km of personal travel inside the meter reading (a personal errand on the way); it is
   * left out of the day's km (Usher management, 27 Nov 2026). Not sent = 0.
   */
  personalKm: count.max(10_000_000).optional(),
  personalNote: z.string().trim().max(200).optional(),
  /** Bus days: the day's fare, entered on the End screen (CTO 11 Nov 2026). */
  fare: rupees.optional(),
  /** The day's other work (settings.otherWork); needed when the day has no Gaon (CTO 12 Nov 2026). */
  otherTasks: tasksInput.optional(),
  note: z.string().trim().max(500).optional(),
});

export const reopenSchema = z.object({ reason: z.string().trim().min(5).max(300) });

/** POST /jadwals/:id/duty-approval — official-duty decision on a full-day mashwara. */
export const dutyApprovalSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  /** The decision the caller saw (null = none yet); a different current decision → 409. */
  expected: z.enum(['approved', 'rejected']).nullable(),
  reason: z.string().trim().max(300).optional(),
});

const correctMoney = z.number().int().min(0).max(100_000_000);
const correctPeople = z.number().int().min(0).max(100_000);

/** POST /jadwals/:id/correct — the Admin's direct correction of a submitted day (correct.ts). */
export const correctSchema = z.object({
  reason: z.string().trim().min(5).max(300),
  travel: z
    .object({
      meterStart: z.number().int().min(0).max(10_000_000).optional(),
      meterEnd: z.number().int().min(0).max(10_000_000).optional(),
      personalKm: z.number().int().min(0).max(10_000_000).optional(),
      fare: correctMoney.optional(),
    })
    .optional(),
  visits: z
    .array(
      z.object({
        visitId: objectId,
        remove: z.literal(true).optional(),
        villageId: objectId.optional(),
        entries: z
          .array(
            z.object({
              index: z.number().int().min(0).max(200),
              amount: correctMoney.optional(),
              qty: z.number().min(0).max(1_000_000).optional(),
              remove: z.literal(true).optional(),
            }),
          )
          .max(200)
          .optional(),
        gsb: z.object({ boxesOpened: correctPeople, amount: correctMoney }).optional(),
        ijtimaParticipants: correctPeople.optional(),
        mashwaraParticipants: correctPeople.optional(),
      }),
    )
    .max(50)
    .optional(),
});
