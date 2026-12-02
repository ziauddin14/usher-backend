import mongoose, { type InferSchemaType, type Model, Schema } from 'mongoose';

export const ENTRY_TYPES = ['amli', 'rukhsat', 'course', 'qafila', 'mashwara_full'] as const;
export const JADWAL_STATUS = ['draft', 'submitted'] as const;
/** Official-duty decision on a full-day mashwara; no decision yet = field absent (pending). */
export const DUTY_DECISIONS = ['approved', 'rejected'] as const;
export type DutyDecision = (typeof DUTY_DECISIONS)[number];
export const VISIT_STEPS = ['donors', 'atiyat', 'ijtima', 'mashwara'] as const;
/** With whom the jadwal was run (Usher management, 2 Dec 2026). An Ushr zimmedar never runs it with another. */
export const COMPANION_KINDS = ['tanha', 'division', 'district', 'event', 'tanzeemi'] as const;
/** Whose mashwara the zimmedar took part in (Usher management, 2 Dec 2026). */
export const MASHWARA_WITH = ['rukn_shura', 'nigran_majlis', 'division', 'district', 'tehsil'] as const;

const money = { type: Number, min: 0, validate: Number.isInteger };
const count = { type: Number, min: 0, validate: Number.isInteger };

/**
 * A ticked meeting task (settings.donorTasks, CTO 12 Nov 2026): its id, the number asked by a
 * count task (e.g. bags), and the chosen parts of a task with parts.
 */
const taskSchema = new Schema(
  {
    id: { type: String, required: true },
    count: { type: Number, min: 1, validate: Number.isInteger },
    parts: { type: [String], default: undefined },
  },
  { _id: false },
);
const tasks = { type: [taskSchema], default: undefined };

/** A donor's fixed monthly atiya (Usher management, 2 Dec 2026): naqd rupees, or a jins item and quantity. */
export const fixedSchema = new Schema(
  {
    kind: { type: String, enum: ['naqd', 'jins'], required: true },
    amount: money,
    item: { type: String },
    qty: { type: Number, min: 0 },
    unit: { type: String },
    /** The day of the month it is given (1–28). */
    day: { type: Number, min: 1, max: 28, validate: Number.isInteger, required: true },
  },
  { _id: false },
);

/** A mashwara the zimmedar took part in: whose, where, from and to (Karachi HH:MM), minutes. */
const mashwaraPartSchema = new Schema(
  {
    with: { type: String, enum: MASHWARA_WITH, required: true },
    place: { type: String, required: true, maxlength: 120 },
    from: { type: String, required: true, match: /^([01]\d|2[0-3]):[0-5]\d$/ },
    to: { type: String, required: true, match: /^([01]\d|2[0-3]):[0-5]\d$/ },
    minutes: { ...count, required: true },
  },
  { _id: false },
);

const visitSchema = new Schema({
  villageId: { type: Schema.Types.ObjectId, ref: 'Village', required: true },
  villageName: { type: String, required: true },
  donors: {
    type: new Schema(
      {
        oldMet: { ...count, default: 0 },
        /** What was done with the old donors met (one list until the donor list is imported). */
        oldTasks: tasks,
        /** Old donors of the Gaon's list met today, with what was done (CTO 12 Nov 2026). */
        met: {
          type: [
            new Schema(
              {
                donorId: { type: Schema.Types.ObjectId, ref: 'Donor', required: true },
                tasks,
                /** The old donor's category (while he has none) and a note (1 Dec 2026). */
                category: { type: String },
                /** A note about this meeting (Usher management, 2 Dec 2026). */
                note: { type: String },
                /** Fixed monthly atiya started or changed at this meeting, or stopped (2 Dec 2026). */
                fixed: { type: fixedSchema },
                fixedStop: { type: Boolean },
                /** This month's fixed atiya received at this meeting. */
                fixedReceived: { type: Boolean },
                /** Open niyyat of this donor received today ("وصول ہو گئی", CTO 13 Nov 2026). */
                closePledges: {
                  type: [{ type: Schema.Types.ObjectId, ref: 'Pledge' }],
                  default: undefined,
                },
              },
              { _id: false },
            ),
          ],
          default: undefined,
        },
        newDonors: [
          new Schema(
            {
              name: { type: String, required: true },
              mobile: { type: String, match: /^03\d{9}$/ },
              acres: { type: Number, min: 0 },
              /** settings.donorCategories id and a free note (Usher management, 1 Dec 2026). */
              category: { type: String },
              note: { type: String },
              /** Gives a fixed monthly atiya (Usher management, 2 Dec 2026). */
              fixed: { type: fixedSchema },
              /** What was done with this donor (multi-select). */
              tasks,
            },
            { _id: false },
          ),
        ],
      },
      { _id: false },
    ),
  },
  atiyat: {
    type: new Schema(
      {
        entries: [
          new Schema(
            {
              type: { type: String, enum: ['niyyat', 'wusooli'], required: true },
              /**
               * Mad (settings.atiyatCategories). Absent on a wusooli entry from 13 Nov 2026 (CTO,
               * option A): the zimmedar writes only the Gaon's naqd total and jins items; the ERP
               * brings the mad.
               */
              category: { type: String },
              /** gsb: the donor's gharelu sadqa box (Usher management, 1 Dec 2026); wusooli only. */
              kind: { type: String, enum: ['naqd', 'jins', 'gsb'], required: true },
              /** Marks a jins wusooli that is an animal (its type in detail, how many in qty). */
              material: { type: String, enum: ['janwar'] },
              amount: { ...money, required: true },
              /** Jins: what (e.g. گندم). */
              detail: { type: String },
              /** Jins: how much, and its unit (e.g. 40 من). */
              qty: { type: Number, min: 0 },
              unit: { type: String },
              /**
               * Niyyat per donor (CTO 13 Nov 2026): عشر or عطیہ, the month by which it is expected,
               * and the donor — an old donor of the Gaon, or a new donor of this visit by name.
               */
              niyyatType: { type: String, enum: ['ushr', 'atiya'] },
              dueMonth: { type: String, match: /^\d{4}-(0[1-9]|1[0-2])$/ },
              /** The full date (Usher management, 1 Dec 2026); older niyyat have only the month. */
              dueDate: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ },
              donorId: { type: Schema.Types.ObjectId, ref: 'Donor' },
              newDonorName: { type: String },
            },
            { _id: false },
          ),
        ],
        /** The Gaon's boxes without a donor: days saved before 1 Dec 2026 only. */
        gsb: { type: new Schema({ boxesOpened: count, amount: money }, { _id: false }) },
      },
      { _id: false },
    ),
  },
  ijtima: {
    type: new Schema(
      {
        held: { type: Boolean, required: true },
        // kisan = "کسان / زمیندار اجتماع" (one thing: kisan in Punjab, zamindar in Sindh) and the
        // tarbiyati halqa (Usher management, 18 Nov 2026). 'zamindar' only on older days.
        type: { type: String, enum: ['kisan', 'zamindar', 'tarbiyati_halqa'] },
        participants: count,
      },
      { _id: false },
    ),
  },
  mashwara: {
    type: new Schema(
      {
        held: { type: Boolean, required: true },
        participants: count,
        note: { type: String, maxlength: 300 },
      },
      { _id: false },
    ),
  },
  savedSteps: [{ type: String, enum: VISIT_STEPS }],
});

const totalsSchema = new Schema(
  {
    villages: count,
    oldDonors: count,
    newDonors: count,
    niyyat: money,
    wusooli: money,
    rewardWusooli: money,
    excludedWusooli: money,
    gsbBoxes: count,
    gsbAmount: money,
    ijtimas: count,
    ijtimaParticipants: count,
    mashwaras: count,
    km: count,
    personalKm: count,
    fare: money,
  },
  { _id: false },
);

const jadwalSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    ajeerCode: { type: String, required: true },
    unitPath: { type: String, required: true },
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    month: { type: String, required: true, match: /^\d{4}-\d{2}$/ },
    entryType: { type: String, enum: ENTRY_TYPES, required: true },
    status: { type: String, enum: JADWAL_STATUS, required: true, default: 'draft' },
    startedAt: { type: Date, required: true },
    submittedAt: { type: Date },
    travel: {
      type: new Schema(
        {
          mode: { type: String, enum: ['bike', 'bus'], required: true },
          meterStart: count,
          meterEnd: count,
          km: count,
          /** Km of personal travel inside the meter reading, left out of km (Usher management, 27 Nov 2026). */
          personalKm: count,
          personalNote: { type: String, maxlength: 200 },
          fare: money,
        },
        { _id: false },
      ),
    },
    note: { type: String, maxlength: 500 },
    /**
     * With whom the jadwal was run (amli days, Usher management 2 Dec 2026). District / Division:
     * the nigran of the zimmedar's own District or Division (userId and name from the system, or a
     * name written when none is in the system). Event: name and ajeer code. Tanzeemi: name and his
     * zimmedari.
     */
    companion: {
      type: new Schema(
        {
          kind: { type: String, enum: COMPANION_KINDS, required: true },
          userId: { type: Schema.Types.ObjectId, ref: 'User' },
          name: { type: String, maxlength: 80 },
          ajeerCode: { type: String, maxlength: 20 },
          zimmedari: { type: String, maxlength: 80 },
        },
        { _id: false },
      ),
    },
    /** The mashwaras of the day: the full-day mashwara, or ones during a jadwal (2 Dec 2026). */
    mashwaras: { type: [mashwaraPartSchema], default: undefined },
    /** The day's other work (settings.otherWork); a day may be Gaon, other work or both (CTO 12 Nov 2026). */
    otherTasks: tasks,
    visits: [visitSchema],
    totals: { type: totalsSchema },
    reopened: [
      new Schema(
        {
          by: { type: Schema.Types.ObjectId, ref: 'User', required: true },
          at: { type: Date, required: true },
          reason: { type: String, required: true },
        },
        { _id: false },
      ),
    ],
    /** Direct corrections by the Admin (CTO 14 Nov 2026), oldest first; details in the audit log. */
    corrections: [
      new Schema(
        {
          by: { type: Schema.Types.ObjectId, ref: 'User', required: true },
          byAjeerCode: { type: String, required: true },
          at: { type: Date, required: true },
          reason: { type: String, required: true },
        },
        { _id: false },
      ),
    ],
    /**
     * Official-duty decision on a submitted full-day mashwara (CTO 6 Nov 2026). Absent = not
     * approved (pending): every record without it — all history included — is Submission only.
     * Only `approved` makes the day Field Activity. Set by the owner's level directly above
     * (POST /jadwals/:id/duty-approval, audited); removed when the jadwal is reopened.
     */
    dutyApproval: {
      type: new Schema(
        {
          status: { type: String, enum: DUTY_DECISIONS, required: true },
          by: { type: Schema.Types.ObjectId, ref: 'User', required: true },
          byAjeerCode: { type: String, required: true },
          at: { type: Date, required: true },
          reason: { type: String, maxlength: 300 },
        },
        { _id: false },
      ),
    },
  },
  { timestamps: true },
);

jadwalSchema.index({ userId: 1, date: 1 }, { unique: true });
jadwalSchema.index({ unitPath: 1, date: 1, status: 1 });
jadwalSchema.index({ unitPath: 1, month: 1, status: 1 });

export type JadwalDoc = InferSchemaType<typeof jadwalSchema>;

export const Jadwal: Model<JadwalDoc> =
  (mongoose.models.Jadwal as Model<JadwalDoc> | undefined) ??
  mongoose.model('Jadwal', jadwalSchema, 'jadwals');
