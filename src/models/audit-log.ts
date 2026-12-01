import mongoose, { type InferSchemaType, type Model, Schema } from 'mongoose';

export const AUDIT_ACTIONS = [
  'LOGIN',
  'LOGIN_FAILED',
  'JADWAL_SUBMIT',
  'JADWAL_REOPEN',
  'VILLAGE_ADD',
  'VILLAGE_INFO',
  'VILLAGE_APPROVE',
  'VILLAGE_REJECT',
  'VILLAGE_MERGE',
  'VILLAGE_REASSIGN',
  'PASSWORD_RESET',
  'PASSWORD_RESET_REQUEST',
  'PASSWORD_CHANGE',
  'USER_PROVISION',
  'MASHWARA_DUTY_APPROVE',
  'MASHWARA_DUTY_REJECT',
  'USER_STATUS',
  'IMPORT_EMPLOYEES',
  'IMPORT_VILLAGES',
  'VILLAGE_CREATE',
  'VILLAGE_RENAME',
  // Own mobile set, changed or removed by the user (no verification, CTO 7 Nov 2026).
  'MOBILE_UPDATE',
  // Daily E-Raseed (ERP) receipts file uploaded at Pakistan level (CTO 11 Nov 2026).
  'ERP_UPLOAD',
  // Shoba Ushar's donor list imported (CTO 12 Nov 2026).
  'IMPORT_DONORS',
  // A District marked a pool Gaon's problem as handled (CTO 13 Nov 2026).
  'VILLAGE_ISSUE_RESOLVE',
  // One-time move to no Tehsil level (CTO 13 Nov 2026): counts only.
  'MIGRATE_NO_TEHSIL',
  // Admin (CTO 14 Nov 2026): a submitted jadwal corrected directly (reason, before / after), and a
  // new zimmedar account created on the dashboard.
  'JADWAL_CORRECT',
  'USER_CREATE',
  'USER_EXTRA_UNITS',
  // A donor's category or note changed by the Admin (Usher management, 1 Dec 2026).
  'DONOR_UPDATE',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

const auditLogSchema = new Schema(
  {
    at: { type: Date, required: true, default: () => new Date() },
    // Unknown for LOGIN_FAILED with an ajeer code that does not exist.
    actorId: { type: Schema.Types.ObjectId, ref: 'User' },
    actorAjeerCode: { type: String, required: true },
    action: { type: String, enum: AUDIT_ACTIONS, required: true },
    targetType: { type: String },
    targetId: { type: String },
    unitPath: { type: String },
    details: { type: Schema.Types.Mixed },
  },
  { timestamps: true },
);

auditLogSchema.index({ at: -1 });
auditLogSchema.index({ actorAjeerCode: 1, at: -1 });

export type AuditLogDoc = InferSchemaType<typeof auditLogSchema>;

export const AuditLog: Model<AuditLogDoc> =
  (mongoose.models.AuditLog as Model<AuditLogDoc> | undefined) ??
  mongoose.model('AuditLog', auditLogSchema, 'auditLogs');
