import prisma from './db.js';
import express from 'express';
import http from 'http';
import { Server as SocketIOServer } from 'socket.io';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

import authRoutes from './routes/auth.js';
import syncRoutes from './routes/sync.js';
import syncDeltaRoutes from './routes/syncDelta.js';
import dashboardRoutes from './routes/dashboard.js';
import businessRoutes from './routes/business.js';
import emailRoutes from './routes/email.js';
import inventoryRoutes from './routes/inventory.js';
import customersRoutes from './routes/customers.js';
import mpesaRoutes from './routes/mpesa.js';
import terminalRoutes from './routes/terminal.js';
import terminalsRoutes from './routes/terminals.js';
import pairingRoutes from './routes/pairing.js';
import adminRoutes from './routes/admin.js';
import settingsRoutes from './routes/settings.js';
import reconciliationRoutes from './routes/reconciliation.js';
import outletsRoutes from './routes/outlets.js';
import ledgerRoutes from './routes/ledger.js';
import setupRoutes from './routes/setup.js';
import documentsRoutes from './routes/documents.js';
import clientsRoutes from './routes/clients.js';
import savedDocsRoutes from './routes/saved-documents.js';
import downloadsRoutes from './routes/downloads.js';
import kraRoutes from './routes/kra.js';
import backupRoutes from './routes/backup.js';
import posBackupRoutes from './routes/posBackup.js';
import licenseRoutes from './routes/license.js';
import usersRoutes from './routes/users.js';

import { wafMiddleware } from './middleware/waf.js';

dotenv.config();

// Prevent transient network/socket errors from crashing the server
process.on('uncaughtException', (err) => {
  console.error('[WebPortal] Uncaught Exception:', err);
});

process.on('unhandledRejection', (reason) => {
  console.error('[WebPortal] Unhandled Rejection:', reason);
});

const app = express();
const server = http.createServer(app);
const io = new SocketIOServer(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  }
});

// Socket.io setup for Webportal
io.on('connection', (socket) => {
  console.log('[WebPortal Socket] Client connected:', socket.id);
  
  // Clients (local-server or web clients) can join a specific business room
  socket.on('join_business', async (businessId, apiKey) => {
    if (apiKey) {
      try {
        const [serverRow, terminalRow, locationRow] = await Promise.all([
          prisma.server.findFirst({ where: { apiKey: String(apiKey) } }).catch(() => null),
          prisma.terminal.findFirst({ where: { apiKey: String(apiKey) } }).catch(() => null),
          prisma.storeLocation.findFirst({ where: { apiKey: String(apiKey) } }).catch(() => null),
        ]);
        const ownerBusinessId =
          serverRow?.businessId || terminalRow?.businessId || locationRow?.businessId;
        if (!ownerBusinessId || ownerBusinessId !== businessId) {
          console.log(`[WebPortal Socket] Rejected join_business for ${businessId} from ${socket.id} (invalid API key)`);
          return;
        }
      } catch {
        return;
      }
    }
    socket.join(`business_${businessId}`);
    console.log(`[WebPortal Socket] ${socket.id} joined business_${businessId}`);
  });

  // When a cloud transaction occurs, it can be emitted to this room
  socket.on('cloud_transaction_created', (data) => {
    // Broadcast downwards to local servers listening
    socket.to(`business_${data.businessId}`).emit('downward_sync_event', data);
  });
  
  // When local server syncs up, broadcast upwards to web portal dashboards
  socket.on('local_transaction_synced', (data) => {
    socket.to(`business_${data.businessId}`).emit('dashboard_update', data);
  });

  socket.on('disconnect', () => {
    console.log('[WebPortal Socket] Client disconnected:', socket.id);
  });
});

// Expose io to the app for use in routes
app.set('io', io);
// Run on 5050 in Vite dev mode so Vite can occupy 3000
const isViteDev = process.argv.includes('--dev');
const PORT = isViteDev ? 5050 : (process.env.PORT || 3000);

// Enable CORS for all origins dynamically (needed for Electron desktop POS clients with credentials)
app.use(cors({
  origin: (origin, callback) => callback(null, true),
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'x-api-key',
    'X-API-KEY',
    'x-outlet-id',
    'X-Outlet-Id',
    'x-business-id',
    'X-Business-Id',
    'x-terminal-id',
    'X-Terminal-Id',
    'x-location-id',
    'X-Location-Id',
    'x-device-id',
    'X-Device-Id',
    'Accept',
    'Origin',
    'X-Requested-With'
  ]
}));

app.use(express.json({ limit: '50mb', verify: (req: any, _res, buf) => { req.rawBody = buf; } }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

// Apply Security WAF & Rate-Limiter Middleware
app.use(wafMiddleware);

// Global Suspension Check Middleware (in-memory cached for 60s to prevent roundtrip latency on every API request)
const suspensionCache = new Map<string, { isSuspended: boolean; timestamp: number }>();
const SUSPENSION_CACHE_TTL = 60 * 1000;

app.use(async (req, res, next) => {
  if (req.path.startsWith('/api/') && req.headers.authorization && !req.path.includes('/auth') && !req.path.includes('/admin')) {
     const token = req.headers.authorization.split(' ')[1];
     try {
       const JWT_SECRET = process.env.JWT_SECRET || 'fallback_secret';
       const jwt = await import('jsonwebtoken');
       const decoded = jwt.default.verify(token, JWT_SECRET) as any;
       
       if (decoded.businessId && !decoded.isSuperAdmin) {
         const cached = suspensionCache.get(decoded.businessId);
         const now = Date.now();
         if (cached && (now - cached.timestamp < SUSPENSION_CACHE_TTL)) {
           if (cached.isSuspended) {
             return res.status(403).json({ error: 'ACCOUNT_SUSPENDED', message: 'Your business account has been suspended.' });
           }
         } else {
           const b = await prisma.business.findUnique({ where: { id: decoded.businessId }, select: { settings: true } });
           let isSuspended = false;
           if (b && b.settings) {
             let settings = b.settings as any;
             if (typeof settings === 'string') {
               try { settings = JSON.parse(settings); } catch(e) {}
             }
             if (settings?.isSuspended) isSuspended = true;
           }
           suspensionCache.set(decoded.businessId, { isSuspended, timestamp: now });
           if (isSuspended) {
             return res.status(403).json({ error: 'ACCOUNT_SUSPENDED', message: 'Your business account has been suspended.' });
           }
         }
       }
     } catch(e) {
        // Let the individual routes handle invalid tokens
     }
  }
  next();
});

// (Static files are served later below)

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/sync/delta', syncDeltaRoutes);
app.use('/api/sync', syncRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/business', businessRoutes);
app.use('/api/email', emailRoutes);
app.use('/api/inventory', inventoryRoutes);
app.use('/api/customers', customersRoutes);
app.use('/api/mpesa', mpesaRoutes);
app.use('/api/mobilemoney', mpesaRoutes); // Daraja friendly alias
app.use('/api/callbacks/payments', mpesaRoutes); // Daraja complains about 'mpesa' in callback URLs
app.use('/api/terminal', terminalRoutes);
app.use('/api/terminals', terminalsRoutes);
app.use('/api/pairing', pairingRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/reconciliation', reconciliationRoutes);
app.use('/api/outlets', outletsRoutes);
app.use('/api/ledger', ledgerRoutes);
app.use('/api/setup', setupRoutes);
app.use('/api/documents', documentsRoutes);
app.use('/api/clients', clientsRoutes);
app.use('/api/saved-documents', savedDocsRoutes);
app.use('/api/downloads', downloadsRoutes);
app.use('/api/kra', kraRoutes);
app.use('/api/backup', backupRoutes);
app.use('/api/pos-backup', posBackupRoutes);
app.use('/api/license', licenseRoutes);
app.use('/api/users', usersRoutes);

// Health check



// Document Verification Route
app.get('/api/verify/:code', async (req, res) => {
  const { code } = req.params;
  const upperCode = code.toUpperCase();
  
  if (!code || code.length < 5) {
    return res.status(404).send('Invalid verification code');
  }

  let docData = null;
  
  try {
    
    
    const getVerificationCode = (str) => {
      let hash = 0;
      for (let i = 0; i < str.length; i++) {
        hash = ((hash << 5) - hash) + str.charCodeAt(i);
        hash |= 0;
      }
      const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
      let codeStr = '';
      let num = Math.abs(hash);
      for (let i = 0; i < 6; i++) {
        codeStr += chars[num % 26];
        num = Math.floor(num / 26);
      }
      return codeStr;
    };

    
    // 0. Check Immutable Export Snapshot FIRST (O(1) fast lookup)
    const snapshot = await prisma.savedDocument.findUnique({ where: { id: `EXP-${upperCode}` }, include: { business: true } });
    if (snapshot) {
       docData = {
          business: snapshot.business, type: snapshot.type, date: snapshot.date, total: snapshot.total,
          customerName: snapshot.customerName, items: JSON.parse(snapshot.items || '[]')
       };
    }

    const allDocs = await prisma.savedDocument.findMany({ include: { business: true } });

    
    // 1. Check New 6-Letter Codes
    for (const d of allDocs) {
       let docNum = '';
         let clientName = '';
         try { 
            const meta = JSON.parse(d.metadata || '{}');
            docNum = meta.docNumber || ''; 
            clientName = meta.clientName || '';
         } catch(e){}
         const str = docNum + clientName;
       if (getVerificationCode(str) === upperCode) {
          docData = {
            business: d.business, type: d.type, date: d.date, total: d.total, 
            customerName: d.customerName, items: JSON.parse(d.items || '[]')
          };
          break;
       }
    }

    // 2. Check Receipts
    if (!docData) {
       const allReceipts = await prisma.receipt.findMany({ include: { business: true, items: true } });
       for (const r of allReceipts) {
          const str = r.receiptNumber + (r.customerPhone || '');
          if (getVerificationCode(str) === upperCode) {
             docData = {
                business: r.business, type: 'RECEIPT', date: r.createdAt, total: r.totalAmount, 
                customerName: r.customerPhone || 'Walk-in', 
                items: r.items.map(i => ({ description: i.productName, quantity: i.quantity, total: i.totalPrice }))
             };
             break;
          }
       }
    }

    // 3. Fallback Old 6-Digit Codes
    
  } catch (err) {
    console.error('Verification error:', err);
  }
  
  if (!docData) {
    return res.status(404).json({ success: false, message: 'Invalid Document' });
  }
  return res.json({ success: true, data: docData });
});



  app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date() });
});

// Serve React Frontend (Monolith Architecture)
// Determine __dirname equivalent in ES Modules
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const clientBuildPath = path.join(__dirname, '../dist');
app.use(express.static(clientBuildPath));

// Wildcard route to handle React Router client-side navigation
app.use((req, res) => {
  res.sendFile(path.join(clientBuildPath, 'index.html'));
});

// -----------------------------------------
// Background Cloud Sync Engine
// -----------------------------------------
setInterval(async () => {
  try {
    // 1. Fetch pending receipts/stock movements from SQLite
    // 2. Send to https://pos.whizpoint.app/api/sync/up
    // 3. Mark as synced locally
    // console.log('[Sync Engine] Background sync completed.');

    
  } catch (err) {

    console.error('[Sync Engine] Background sync failed:', err);
  }
}, 60000); // Run every 60 seconds

server.listen(PORT, () => {
  if (PORT == 3000) {
    console.log(`🚀 Cloud Web App (Back Office) running in ${process.env.NODE_ENV} mode on port ${PORT}`);
    console.log(`🚀 Cloud Web App (Back Office) Dev Url: https://pos.whizpoint.app`);
  } else {
    console.log(`🖥️  Local Admin Server running in ${process.env.NODE_ENV} mode on port ${PORT}`);
  }
});

