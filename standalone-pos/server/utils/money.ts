export function round2(value: number): number {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export function round3(value: number): number {
  return Math.round((Number(value) + Number.EPSILON) * 1000) / 1000;
}

export function toNumber(value: unknown, fallback = 0): number {
  const parsed = typeof value === 'number' ? value : parseFloat(String(value ?? '').replace(/,/g, ''));
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function isValidPin(pin: unknown): boolean {
  return typeof pin === 'string' && /^\d{4,6}$/.test(pin.trim());
}

export function normalizeBarcode(value: unknown): string {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, '');
}

export function barcodeVariants(value: string): string[] {
  const code = normalizeBarcode(value);
  if (!code) return [];
  const variants = new Set<string>([code]);
  if (/^\d+$/.test(code)) {
    variants.add(code.replace(/^0+/, ''));
    if (code.length === 12) variants.add(`0${code}`);
    if (code.length === 13 && code.startsWith('0')) variants.add(code.slice(1));
    variants.add(code.padStart(13, '0'));
  }
  return [...variants].filter(Boolean);
}

export function money(value: number): string {
  return round2(value).toFixed(2);
}

export function paymentMethodLabel(method: string): string {
  const map: Record<string, string> = {
    CASH: 'Cash',
    MPESA: 'M-Pesa',
    CARD: 'Card',
    BANK: 'Bank Transfer',
    CREDIT: 'Credit',
    SPLIT: 'Split',
  };
  return map[String(method || '').toUpperCase()] || method || 'Unknown';
}

export function normalizePaymentMethod(value: unknown): string {
  const method = String(value || 'CASH').trim().toUpperCase();
  const allowed = ['CASH', 'MPESA', 'CARD', 'BANK', 'CREDIT'];
  return allowed.includes(method) ? method : 'CASH';
}
