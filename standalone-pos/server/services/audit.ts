import { randomUUID } from 'node:crypto';
import { nowIso, run } from '../db';

export type AuditEntry = {
  action: string;
  entityType?: string | null;
  entityId?: string | null;
  productId?: string | null;
  productName?: string | null;
  quantity?: number | null;
  amount?: number | null;
  reason?: string | null;
  cashierId?: string | null;
  cashierName?: string | null;
  managerId?: string | null;
  managerName?: string | null;
  managerRole?: string | null;
  metadata?: Record<string, any> | null;
  businessId: string;
  outletId?: string;
};

export function recordAudit(entry: AuditEntry) {
  const now = nowIso();
  const id = randomUUID();
  run(
    `INSERT INTO "AuditLog"
      (id, businessId, outletId, action, entityType, entityId, productId, productName, quantity, amount,
       reason, cashierId, cashierName, managerId, managerName, managerRole, metadata, createdAt, updatedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      entry.businessId,
      entry.outletId || '1',
      entry.action,
      entry.entityType || null,
      entry.entityId || null,
      entry.productId || null,
      entry.productName || null,
      entry.quantity ?? null,
      entry.amount ?? null,
      entry.reason || null,
      entry.cashierId || null,
      entry.cashierName || null,
      entry.managerId || null,
      entry.managerName || null,
      entry.managerRole || null,
      entry.metadata ? JSON.stringify(entry.metadata) : null,
      now,
      now,
    ],
  );
  return id;
}
