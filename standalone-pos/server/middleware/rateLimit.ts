type Options = {
  windowMs?: number;
  max?: number;
  message?: string;
  keyPrefix?: string;
};

type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();

function clientKey(req: any, prefix: string) {
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const ip = forwarded || req.ip || req.socket?.remoteAddress || 'local';
  return `${prefix}:${ip}`;
}

export function rateLimit(options: Options = {}) {
  const windowMs = options.windowMs ?? 60_000;
  const max = options.max ?? 20;
  const prefix = options.keyPrefix || 'general';
  const message = options.message || 'Too many attempts. Please wait a moment and try again.';

  return (req: any, res: any, next: any) => {
    const key = clientKey(req, prefix);
    const now = Date.now();
    const bucket = buckets.get(key);
    if (!bucket || bucket.resetAt < now) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    bucket.count += 1;
    if (bucket.count > max) {
      const retry = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retry));
      return res.status(429).json({ error: `${message} (${retry}s)` });
    }
    return next();
  };
}

export function resetRateLimits() {
  buckets.clear();
}
