// With whom a jadwal was run (Usher management, 2 Dec 2026): alone, or with the nigran of the
// zimmedar's own District or Division (his name comes from the system), an event zimmedar (name and
// ajeer code) or a tanzeemi zimmedar (name and zimmedari). An Ushr zimmedar never runs a jadwal with
// another Ushr zimmedar.
import { Types } from 'mongoose';
import type { AuthUser } from '../../lib/auth.js';
import { connectDb } from '../../lib/db.js';
import { AppError } from '../../lib/errors.js';
import { User } from '../../models/user.js';
import type { CompanionInput } from './schemas.js';

/** The unit paths above and including the user's own: "A/B/C" → A, A/B, A/B/C. */
const pathsUp = (unitPath: string) =>
  unitPath.split('/').map((_, i, parts) => parts.slice(0, i + 1).join('/'));

/** The nigran(s) of the zimmedar's own District and Division, for the start screen. */
export async function companionOptions(user: AuthUser) {
  await connectDb();
  const people = await User.find({
    isActive: true,
    role: { $in: ['district', 'division'] },
    unitPath: { $in: pathsUp(user.unitPath) },
  })
    .select('name nameUr role')
    .sort({ name: 1 })
    .lean();
  const of = (role: string) =>
    people
      .filter((p) => p.role === role)
      .map((p) => ({ id: String(p._id), name: p.nameUr || p.name }));
  return { district: of('district'), division: of('division') };
}

/** What is stored: a District / Division nigran is checked and named from the system. */
export async function resolveCompanion(user: AuthUser, input: CompanionInput) {
  if (input.kind === 'tanha') return { kind: input.kind };
  if (input.kind === 'event' || input.kind === 'tanzeemi') return input;
  if (input.userId) {
    const p = await User.findOne({
      _id: new Types.ObjectId(input.userId),
      isActive: true,
      role: input.kind,
      unitPath: { $in: pathsUp(user.unitPath) },
    })
      .select('name nameUr')
      .lean();
    if (!p) {
      throw new AppError(400, 'VALIDATION_FAILED', 'Not the nigran of your District / Division', {
        reason: 'COMPANION_NOT_FOUND',
      });
    }
    return { kind: input.kind, userId: p._id, name: p.nameUr || p.name };
  }
  if (!input.name) {
    throw new AppError(400, 'VALIDATION_FAILED', 'Choose the nigran or write his name', {
      reason: 'COMPANION_NAME_REQUIRED',
    });
  }
  return { kind: input.kind, name: input.name };
}
