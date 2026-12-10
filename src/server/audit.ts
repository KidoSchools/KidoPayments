import { AuditLog, Counter } from '@/models/Support';
import type { Actor } from './context';

export type AuditEntity = 'user' | 'cost_centre' | 'cost_category' | 'vendor' | 'approval' | 'bill' | 'settings' | 'payment' | 'learning';

/** Records a change for the admin Change Log. */
export async function audit(
  actor: Pick<Actor, 'id' | 'name'> | null,
  entity: AuditEntity,
  entityId: string | null,
  action: string,
  summary: string,
  changes?: Record<string, unknown>,
): Promise<void> {
  await AuditLog.create({
    actorId: actor?.id,
    actorName: actor?.name ?? 'System',
    entity,
    entityId: entityId ?? undefined,
    action,
    summary,
    changes,
  });
}

export async function listAudit(opts: { entity?: string; limit?: number; before?: Date } = {}) {
  const q: Record<string, unknown> = {};
  if (opts.entity) q.entity = opts.entity;
  if (opts.before) q.createdAt = { $lt: opts.before };
  return AuditLog.find(q)
    .sort({ createdAt: -1 })
    .limit(Math.min(opts.limit ?? 100, 500))
    .lean();
}

/** Next number in a named sequence, atomically. */
export async function nextSeq(name: string): Promise<number> {
  const doc = await Counter.findOneAndUpdate({ _id: name }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: 'after' }).lean();
  return doc!.seq;
}

/** e.g. formatRef('KB', 2026, 7) → KB-2026-0007 */
export const formatRef = (prefix: string, year: number, seq: number) => `${prefix}-${year}-${String(seq).padStart(4, '0')}`;
