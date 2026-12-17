import express from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import http from 'node:http';
import { initialiseDatabase } from './db';
import { loadConfig, publicConfig } from './config';
import { getDataDirInfo } from './paths';
import authRoutes from './routes/auth';
import userRoutes from './routes/users';
import productRoutes from './routes/products';
import stockRoutes from './routes/stock';
import salesRoutes from './routes/sales';
import auditRoutes from './routes/audit';
import dashboardRoutes from './routes/dashboard';
import reportRoutes from './routes/reports';
import settingsRoutes from './routes/settings';
import setupRoutes from './routes/setup';
import mpesaRoutes from './routes/mpesa';
import backupRoutes from './routes/backup';
import { startBackupScheduler } from './services/backup';
import { startRealtime } from './services/realtime';
import licenseRoutes from './routes/license';
import { licenseState, startLicenseChecks } from './services/license';
import syncRoutes from './routes/sync';
import customerRoutes from './routes/customers';
import supplierRoutes from './routes/suppliers';
import { errorHandler, notFound } from './middleware/errors';
import { autoSyncTick } from './services/cloudSync';

export type StartOptions = {
  port?: number;
  host?: string;
};

let httpServer: http.Server | null = null;
let syncTimer: NodeJS.Timeout | null = null;
let activePort = 0;

function resolveClientDist() {
  const candidates = [
    path.join(__dirname, '..', 'client', 'dist'),
    path.join(process.cwd(), 'client', 'dist'),
    path.join(__dirname, 'client'),
  ];
  return candidates.find((candidate) => fs.existsSync(path.join(candidate, 'index.html'))) || null;
}

export function createApp() {
  initialiseDatabase();
  const config = loadConfig();

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)) return callback(null, true);
        if (config.backofficeUrl && origin === config.backofficeUrl) return callback(null, true);
        return callback(null, true);
      },
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      app: 'WhizPoint Standalone POS',
      time: new Date().toISOString(),
      port: activePort || undefined,
      linked: !!config.backofficeUrl && !!config.apiKey,
      data: getDataDirInfo(),
    });
  });

  app.get('/api/version', (_req, res) =>
    res.json({
      app: 'WhizPoint Standalone POS',
      version: '1.0.0',
      api: 1,
      singleOutlet: true,
      mode: publicConfig().mode,
    }),
  );

  // License enforcement: selling and stock mutations require an active
  // license (trial + grace pass; auth, license and read routes always do).
  app.use((req, res, next) => {
    const guarded =
      (req.path.startsWith('/api/sales') && req.method === 'POST') ||
      (req.path.startsWith('/api/stock') && req.method === 'POST') ||
      (req.path.startsWith('/api/products') && req.method !== 'GET');
    if (!guarded) return next();
    const state = licenseState();
    if (state.locked) {
      return res.status(403).json({
        error: 'This POS license is not active. Activate a license to continue selling.',
        code: 'LICENSE_REQUIRED',
        state: state.state,
      });
    }
    return next();
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/users', userRoutes);
  app.use('/api/staff', userRoutes);
  app.use('/api/products', productRoutes);
  app.use('/api/inventory', productRoutes);
  app.use('/api/stock', stockRoutes);
  app.use('/api/sales', salesRoutes);
  app.use('/api/receipts', salesRoutes);
  app.use('/api/audit', auditRoutes);
  app.use('/api/dashboard', dashboardRoutes);
  app.use('/api/reports', reportRoutes);
  app.use('/api/settings', settingsRoutes);
  app.use('/api/setup', setupRoutes);
  app.use('/api/mpesa', mpesaRoutes);
  app.use('/api/backup', backupRoutes);
  app.use('/api/license', licenseRoutes);
  app.use('/api/sync', syncRoutes);
  app.use('/api/customers', customerRoutes);
  app.use('/api/suppliers', supplierRoutes);

  app.use('/api', notFound);

  const clientDist = resolveClientDist();
  if (clientDist) {
    app.use(express.static(clientDist, { index: false, maxAge: '1h' }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) return next();
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res
        .status(200)
        .type('html')
        .send(
          `<!doctype html><html><head><title>WhizPoint POS</title></head><body style="font-family:Segoe UI,sans-serif;padding:40px">
            <h1>WhizPoint POS API is running</h1>
            <p>The POS interface has not been built yet. Run <code>npm run build</code>.</p>
            <p><a href="/api/health">API health</a></p>
          </body></html>`,
        );
    });
  }

  app.use(errorHandler);
  return app;
}

export function startServer(options: StartOptions = {}): Promise<{ url: string; port: number }> {
  if (httpServer) {
    return Promise.resolve({ url: `http://127.0.0.1:${activePort}`, port: activePort });
  }
  const app = createApp();
  const port = Number(options.port || process.env.PORT || 5055);
  const host = options.host || '127.0.0.1';
  activePort = port;

  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.once('error', reject);
    server.listen(port, host, () => {
      httpServer = server;
      activePort = (server.address() as any)?.port || port;
      console.log(`[server] WhizPoint POS API listening on http://${host}:${activePort}`);
      if (!syncTimer) {
        syncTimer = setInterval(() => {
          autoSyncTick().catch((error) => console.warn('[sync] auto-sync failed:', error));
        }, 60_000);
        syncTimer.unref?.();
      }
      startRealtime();
      startBackupScheduler();
      startLicenseChecks();
      resolve({ url: `http://${host}:${activePort}`, port: activePort });
    });
  });
}

export function stopServer(): Promise<void> {
  return new Promise((resolve) => {
    if (syncTimer) {
      clearInterval(syncTimer);
      syncTimer = null;
    }
    if (!httpServer) return resolve();
    const server = httpServer;
    httpServer = null;
    server.close(() => resolve());
  });
}

const isDirectRun =
  typeof require !== 'undefined' && typeof module !== 'undefined' && require.main === module;

if (isDirectRun) {
  const port = Number(process.env.PORT) || 5055;
  startServer({ port }).catch((error) => {
    console.error('[server] Failed to start:', error);
    process.exit(1);
  });
  process.on('SIGINT', () => stopServer().then(() => process.exit(0)));
  process.on('SIGTERM', () => stopServer().then(() => process.exit(0)));
}
