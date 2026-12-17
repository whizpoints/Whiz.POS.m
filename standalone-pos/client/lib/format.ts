export function formatMoney(value: number | null | undefined, currency = 'KES') {
  const amount = Number(value || 0);
  const formatted = amount.toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${currency} ${formatted}`;
}

export function formatQty(value: number | null | undefined) {
  const quantity = Number(value || 0);
  if (Number.isInteger(quantity)) return String(quantity);
  return String(Math.round(quantity * 1000) / 1000);
}

export function formatDate(value: string | null | undefined) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString('en-KE', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDateOnly(value: string | null | undefined) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString('en-KE', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

export function daysAgoIso(days: number) {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return date.toISOString().slice(0, 10);
}

export function round(value: number, decimals = 2) {
  const factor = 10 ** decimals;
  return Math.round((Number(value) + Number.EPSILON) * factor) / factor;
}

export const UNIT_OPTIONS = ['pcs', 'kg', 'g', 'L', 'ml', 'pack', 'box', 'dozen'];

export function unitTypeFor(label: string) {
  if (label === 'kg' || label === 'g') return 'WEIGHT';
  if (label === 'L' || label === 'ml') return 'VOLUME';
  return 'COUNT';
}

export function roleLabel(role?: string | null) {
  const value = String(role || '').toUpperCase();
  const map: Record<string, string> = {
    ADMIN: 'Administrator',
    MANAGER: 'Manager',
    SUPERVISOR: 'Supervisor',
    CASHIER: 'Cashier',
    STOCK: 'Stock Controller',
  };
  return map[value] || value || 'Staff';
}
