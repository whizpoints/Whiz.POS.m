export function notFound(_req: any, res: any) {
  res.status(404).json({ error: 'Not found' });
}

export function errorHandler(error: any, _req: any, res: any, _next: any) {
  const status = Number(error?.status) || 500;
  if (status >= 500) {
    console.error('[api] Unhandled error:', error);
  }
  res.status(status).json({
    error: error?.publicMessage || error?.message || 'Unexpected server error',
  });
}

export function httpError(status: number, message: string) {
  const error: any = new Error(message);
  error.status = status;
  error.publicMessage = message;
  return error;
}

export function asyncHandler(fn: (req: any, res: any, next: any) => any) {
  return (req: any, res: any, next: any) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}
