import { io, type Socket } from 'socket.io-client';
import { isLinked, loadConfig } from '../config';
import { recordExternalMpesaPayment } from '../routes/mpesa';

// Realtime payment mirror: the backoffice pushes mpesa_payment_received /
// mpesa_payment_enriched over Socket.IO the moment Daraja callbacks land.
// We persist them locally so the checkout feed and STK confirmation see
// payments instantly instead of waiting on ledger-search polling lag.
let socket: Socket | null = null;
let timer: NodeJS.Timeout | null = null;

function handle(payload: any) {
  try {
    recordExternalMpesaPayment(payload);
  } catch {}
}

function tryConnect() {
  if (socket) return;
  if (!isLinked()) return;
  const cfg = loadConfig();
  if (!cfg.cloudBusinessId || !cfg.backofficeUrl) return;
  socket = io(cfg.backofficeUrl, {
    transports: ['websocket', 'polling'],
    reconnectionDelay: 3000,
    reconnectionAttempts: Infinity,
    timeout: 15000,
  });
  socket.on('connect', () => {
    socket?.emit('join_business', cfg.cloudBusinessId, cfg.apiKey);
  });
  socket.on('mpesa_payment_received', handle);
  socket.on('mpesa_payment_enriched', handle);
}

export function realtimeStatus() {
  return {
    connected: Boolean(socket?.connected),
    active: Boolean(socket?.active),
  };
}

export function startRealtime() {
  if (timer) return;
  tryConnect();
  timer = setInterval(tryConnect, 60_000);
  timer.unref?.();
}
