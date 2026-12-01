import mongoose, { type InferSchemaType, type Model, Schema } from 'mongoose';

const categorySchema = new Schema(
  {
    id: { type: String, required: true },
    labelUr: { type: String, required: true },
    labelRoman: { type: String, required: true },
    rewardIncluded: { type: Boolean, required: true },
    order: { type: Number, required: true },
  },
  { _id: false },
);

const labelled = {
  labelUr: { type: String, required: true },
  labelRoman: { type: String, required: true },
};

/** A meeting task (settings.donorTasks, CTO 12 Nov 2026); see modules/settings/donor-tasks.ts. */
const donorTaskSchema = new Schema(
  {
    id: { type: String, required: true },
    ...labelled,
    order: { type: Number, required: true },
    count: { type: new Schema(labelled, { _id: false }) },
    parts: {
      type: [new Schema({ id: { type: String, required: true }, ...labelled }, { _id: false })],
      default: undefined,
    },
  },
  { _id: false },
);

/** Single document `_id: 'app'` — every configurable rule (data model `settings`). */
const settingSchema = new Schema(
  {
    _id: { type: String, required: true },
    backdateDays: { type: Number, required: true },
    maxKmPerDay: { type: Number, required: true },
    weekStartsOn: { type: Number, required: true },
    atiyatCategories: { type: [categorySchema], required: true },
    reward: {
      periods: [
        new Schema(
          {
            id: { type: String, required: true },
            startMonth: { type: Number, required: true },
            months: { type: Number, required: true },
          },
          { _id: false },
        ),
      ],
      divisor: { type: Number, required: true },
      tiers: [
        new Schema(
          { minAvg: { type: Number, required: true }, amount: { type: Number, required: true } },
          { _id: false },
        ),
      ],
      nearPct: { type: Number, required: true },
    },
    targets: {
      newDonorsPerOutdoorDay: { type: Number, required: true },
      ijtimaPerMonth: { type: Number, required: true },
      mashwaraPerMonth: { type: Number, required: true },
    },
    /** Absent in an older document: getSettings() then uses the seed default list. */
    donorTasks: { type: [donorTaskSchema], default: undefined },
    /** The day's other work (same shape); absent → the seed default list. */
    otherWork: { type: [donorTaskSchema], default: undefined },
    /** Crops of a Gaon (CTO 17 Nov 2026); absent → the seed default list (empty until given). */
    crops: {
      type: [
        new Schema(
          {
            id: { type: String, required: true },
            ...labelled,
            order: { type: Number, required: true },
          },
          { _id: false },
        ),
      ],
      default: undefined,
    },
    /** Donor categories (Usher management, 1 Dec 2026); absent → the seed default list. */
    donorCategories: {
      type: [
        new Schema(
          {
            id: { type: String, required: true },
            ...labelled,
            order: { type: Number, required: true },
            land: { type: Boolean },
          },
          { _id: false },
        ),
      ],
      default: undefined,
    },
  },
  { timestamps: true },
);

export type SettingDoc = InferSchemaType<typeof settingSchema>;

export const Setting: Model<SettingDoc> =
  (mongoose.models.Setting as Model<SettingDoc> | undefined) ??
  mongoose.model('Setting', settingSchema, 'settings');
