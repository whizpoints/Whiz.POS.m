import bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import {
  one,
  query,
  run,
  tx,
  nowIso,
  getBusinessId,
  getBusinessSettings,
  updateBusinessSettings,
  getOutletId,
  getLocationId,
} from '../db';
import { loadConfig, saveConfig, isLinked } from '../config';
import { round2, round3 } from '../utils/money';

const REQUEST_TIMEOUT = 20_000;
let syncing = false;

function logSync(type: string, status: string, details: any) {
  try {
    const now = nowIso();
    run(
      `INSERT INTO "SyncLog" (id, businessId, outletId, terminal, type, status, details, createdAt, updatedAt)
       VALUES (?, ?, ?, 'standalone', ?, ?, ?, ?, ?)`,
      [
        randomUUID(),
        getBusinessId(),
        getOutletId(),
        type,
        status,
        typeof details === 'string' ? details : JSON.stringify(details ?? null),
        now,
        now,
      ],
    );
    run(
      `DELETE FROM "SyncLog" WHERE id NOT IN (SELECT id FROM "SyncLog" ORDER BY createdAt DESC LIMIT 2000)`,
    );
  } catch (error) {
    console.warn('[sync] Could not write sync log:', error);
  }
}

async function request(method: 'GET' | 'POST', path: string, body?: any) {
  const config = loadConfig();
  if (!config.backofficeUrl) throw new Error('No backoffice server is linked yet.');
  if (!config.apiKey) throw new Error('The backoffice API key is missing.');
  const url = `${config.backofficeUrl}${path}`;
  const response = await fetch(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': config.apiKey,
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT),
  });
  const text = await response.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  if (!response.ok) {
    const message = data?.error || data?.message || `Sync request failed (${response.status})`;
    throw new Error(message);
  }
  return data;
}

// ---------------------------------------------------------------------------
// PULL: apply cloud changes to the local database
// ---------------------------------------------------------------------------
function applyUsers(users: any[]) {
  for (const user of users || []) {
    if (!user?.name) continue;
    const email = String(user.email || `${String(user.name).toLowerCase().replace(/[^a-z0-9]/g, '')}@pos.local`);
    const existing = one<any>('SELECT * FROM "User" WHERE id = ? OR lower(email) = lower(?)', [
      String(user.id || ''),
      email,
    ]);
    const now = user.updatedAt ? new Date(user.updatedAt).toISOString() : nowIso();
    const role = String(user.role || 'CASHIER').toUpperCase();
    if (existing) {
      // Never overwrite a locally issued PIN or card with a cloud sync.
      run(
        'UPDATE "User" SET name = ?, role = ?, isActive = ?, updatedAt = ? WHERE id = ?',
        [String(user.name), role, user.isActive === false ? 0 : 1, now, existing.id],
      );
    } else {
      const rawPassword = String(user.password || '');
      const passwordHash = rawPassword.startsWith('$2')
        ? rawPassword
        : bcrypt.hashSync(rawPassword || 'pos1234', 10);
      run(
        `INSERT INTO "User"
          (id, businessId, locationId, outletId, email, username, password, pin, pinHash, name, role,
           isActive, mustChangePin, lastLoginAt, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, NULL, ?, NULL, NULL, ?, ?, ?, 0, NULL, ?, ?)`,
        [
          String(user.id || randomUUID()),
          getBusinessId(),
          getLocationId(),
          getOutletId(),
          email,
          passwordHash,
          String(user.name),
          ['ADMIN', 'MANAGER', 'SUPERVISOR', 'CASHIER', 'STOCK'].includes(role) ? role : 'CASHIER',
          user.isActive === false ? 0 : 1,
          user.createdAt ? new Date(user.createdAt).toISOString() : now,
          now,
        ],
      );
    }
  }
}

function applyProducts(products: any[]) {
  for (const product of products || []) {
    if (!product?.name) continue;
    const sku = String(product.sku || product.barcode || product.id);
    const taxRate =
      product.taxRate === undefined || product.taxRate === null ? 16 : Number(product.taxRate) || 0;
    const existing =
      one<any>('SELECT * FROM "Product" WHERE id = ?', [String(product.id || '')]) ||
      one<any>('SELECT * FROM "Product" WHERE sku = ?', [sku]) ||
      (product.barcode ? one<any>('SELECT * FROM "Product" WHERE barcode = ?', [String(product.barcode)]) : null);

    const now = product.updatedAt ? new Date(product.updatedAt).toISOString() : nowIso();
    const values = [
      String(sku),
      product.barcode ? String(product.barcode) : null,
      String(product.name),
      product.category ? String(product.category) : null,
      round2(Number(product.price || 0)),
      round2(Number(product.costPrice || 0)),
      now,
    ];
    if (existing) {
      run(
        `UPDATE "Product" SET sku = ?, barcode = ?, name = ?, category = ?, price = ?, costPrice = ?, taxRate = ?, updatedAt = ?
          WHERE id = ?`,
        [...values.slice(0, 6), taxRate, now, existing.id],
      );
    } else {
      run(
        `INSERT INTO "Product"
          (id, businessId, sku, barcode, name, category, price, costPrice, taxRate, reorderLevel,
           unitLabel, unitType, allowDecimal, isActive, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 5, 'pcs', 'COUNT', 0, 1, ?, ?)`,
        [
          String(product.id || randomUUID()),
          getBusinessId(),
          ...values.slice(0, 6),
          taxRate,
          now,
          now,
        ],
      );
    }
  }
}

/**
 * Resolve a cloud product reference to the local row: by cloud id first,
 * then by the embedded product's SKU/barcode (covers tills where the same
 * real product was created locally under a different id before linking).
 */
function resolveLocalProduct(cloudProductId: unknown, embedded?: any) {
  const byId = one<any>('SELECT id FROM "Product" WHERE id = ?', [String(cloudProductId || '')]);
  if (byId) return byId;
  if (embedded?.sku) {
    const bySku = one<any>('SELECT id FROM "Product" WHERE sku = ?', [String(embedded.sku)]);
    if (bySku) return bySku;
  }
  if (embedded?.barcode) {
    const byBarcode = one<any>('SELECT id FROM "Product" WHERE barcode = ?', [
      String(embedded.barcode),
    ]);
    if (byBarcode) return byBarcode;
  }
  return null;
}

function applyStoreLocations(rows: any[]) {
  for (const row of rows || []) {
    if (!row?.id || !row?.name) continue;
    const existing = one<any>('SELECT id FROM "StoreLocation" WHERE id = ?', [String(row.id)]);
    if (existing) {
      run('UPDATE "StoreLocation" SET name = ?, address = ?, scopeId = ?, updatedAt = ? WHERE id = ?', [
        String(row.name),
        row.address ? String(row.address) : null,
        row.scopeId ? String(row.scopeId) : null,
        nowIso(),
        existing.id,
      ]);
    } else {
      run(
        `INSERT INTO "StoreLocation" (id, businessId, name, address, scopeId, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          String(row.id),
          getBusinessId(),
          String(row.name),
          row.address ? String(row.address) : null,
          row.scopeId ? String(row.scopeId) : null,
          row.createdAt ? new Date(row.createdAt).toISOString() : nowIso(),
          nowIso(),
        ],
      );
    }
  }
}

function applyInventory(rows: any[]) {
  for (const row of rows || []) {
    if (!row?.productId) continue;
    const product = resolveLocalProduct(row.productId, row.product);
    if (!product) continue;
    // Bucket = the row's own outlet (display stock for that outlet) or, when
    // no outlet is set, the store at that location. A till only SELLS from
    // its own outlet bucket; everything else is store/backroom stock.
    const rowOutletId = row.outletId ? String(row.outletId) : null;
    const rowLocationId = row.locationId ? String(row.locationId) : getLocationId();
    // Display bucket = this till's cloud outlet, or a location-scoped row for
    // this till's own location (shared inventory). Display rows normalise to
    // the LOCAL (location, outlet) keys the till sells from; everything else
    // keeps its cloud keys as store/backroom stock.
    const appConfig = loadConfig();
    const ownOutletId = appConfig.cloudOutletId || null;
    const ownLocationId = appConfig.cloudLocationId || getLocationId();
    const isOwnDisplay =
      (rowOutletId !== null && ownOutletId !== null && rowOutletId === ownOutletId) ||
      (rowOutletId !== null && ownOutletId === null && rowLocationId === ownLocationId) ||
      (rowOutletId === null && rowLocationId === ownLocationId);
    const bucketOutletId = isOwnDisplay ? getOutletId() : rowOutletId;
    const bucketLocationId = isOwnDisplay ? getLocationId() : rowLocationId;
    if (!one<any>('SELECT id FROM "StoreLocation" WHERE id = ?', [bucketLocationId])) {
      run(
        'INSERT INTO "StoreLocation" (id, businessId, name, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?)',
        [bucketLocationId, getBusinessId(), `Store ${bucketLocationId.slice(0, 8)}`, nowIso(), nowIso()],
      );
    }
    const existing = one<any>(
      bucketOutletId
        ? 'SELECT * FROM "ProductInventory" WHERE productId = ? AND locationId = ? AND outletId = ?'
        : 'SELECT * FROM "ProductInventory" WHERE productId = ? AND locationId = ? AND outletId IS NULL',
      bucketOutletId ? [product.id, bucketLocationId, bucketOutletId] : [product.id, bucketLocationId],
    );
    const stock = Number(row.stock || 0);
    const reorder = Number(row.reorderLevel || 5);
    const now = row.updatedAt ? new Date(row.updatedAt).toISOString() : nowIso();
    if (existing) {
      run('UPDATE "ProductInventory" SET stock = ?, reorderLevel = ?, updatedAt = ? WHERE id = ?', [
        stock,
        reorder,
        now,
        existing.id,
      ]);
    } else {
      run(
        `INSERT INTO "ProductInventory" (id, productId, locationId, outletId, stock, reorderLevel, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [randomUUID(), product.id, bucketLocationId, bucketOutletId, stock, reorder, now],
      );
    }
  }
}

function applyMovements(rows: any[]) {
  for (const row of rows || []) {
    if (!row?.id || !row?.productId) continue;
    const product = resolveLocalProduct(row.productId, row.product);
    if (!product) continue;
    if (one<any>('SELECT id FROM "StockMovement" WHERE id = ?', [String(row.id)])) continue;
    const now = row.timestamp ? new Date(row.timestamp).toISOString() : nowIso();
    run(
      `INSERT INTO "StockMovement"
        (id, businessId, productId, locationId, outletId, type, quantity, unitCost, reference, reason, userId, timestamp, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
      [
        String(row.id),
        getBusinessId(),
        product.id,
        getLocationId(),
        getOutletId(),
        String(row.type || 'SYNC').toUpperCase(),
        Number(row.quantity || 0),
        row.unitCost === undefined || row.unitCost === null ? null : Number(row.unitCost),
        row.reference ? String(row.reference) : null,
        row.reason ? String(row.reason) : null,
        now,
        row.updatedAt ? new Date(row.updatedAt).toISOString() : now,
      ],
    );
  }
}

function applyCustomers(rows: any[]) {
  for (const row of rows || []) {
    if (!row?.name) continue;
    const existing = one<any>('SELECT id FROM "Customer" WHERE id = ? OR (phone IS NOT NULL AND phone = ?)', [
      String(row.id || ''),
      row.phone ? String(row.phone) : '',
    ]);
    const now = row.updatedAt ? new Date(row.updatedAt).toISOString() : nowIso();
    if (existing) {
      run('UPDATE "Customer" SET name = ?, phone = ?, email = ?, updatedAt = ? WHERE id = ?', [
        String(row.name),
        row.phone ? String(row.phone) : null,
        row.email ? String(row.email) : null,
        now,
        existing.id,
      ]);
    } else {
      run(
        `INSERT INTO "Customer" (id, businessId, name, phone, email, loyaltyPoints, totalSpent, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?)`,
        [
          String(row.id || randomUUID()),
          getBusinessId(),
          String(row.name),
          row.phone ? String(row.phone) : null,
          row.email ? String(row.email) : null,
          now,
          now,
        ],
      );
    }
  }
}

function applySuppliers(rows: any[]) {
  for (const row of rows || []) {
    if (!row?.name) continue;
    const existing = one<any>('SELECT id FROM "Supplier" WHERE id = ? OR name = ?', [
      String(row.id || ''),
      String(row.name),
    ]);
    const now = row.updatedAt ? new Date(row.updatedAt).toISOString() : nowIso();
    if (existing) {
      run('UPDATE "Supplier" SET name = ?, contact = ?, phone = ?, email = ?, address = ?, updatedAt = ? WHERE id = ?', [
        String(row.name),
        row.contact ? String(row.contact) : null,
        row.phone ? String(row.phone) : null,
        row.email ? String(row.email) : null,
        row.address ? String(row.address) : null,
        now,
        existing.id,
      ]);
    } else {
      run(
        `INSERT INTO "Supplier" (id, businessId, name, contact, phone, email, address, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          String(row.id || randomUUID()),
          getBusinessId(),
          String(row.name),
          row.contact ? String(row.contact) : null,
          row.phone ? String(row.phone) : null,
          row.email ? String(row.email) : null,
          row.address ? String(row.address) : null,
          now,
          now,
        ],
      );
    }
  }
}

function applyMpesaConfigs(rows: any[]) {
  const config = loadConfig();
  for (const row of rows || []) {
    if (!row) continue;
    const existing = one<any>('SELECT id FROM "MpesaConfig" WHERE id = ?', [String(row.id || '')]);
    if (existing) {
      run(
        `UPDATE "MpesaConfig" SET merchantType = ?, tillNumber = ?, paybillNumber = ?, accountReference = ?,
           environment = ?, consumerKey = ?, consumerSecret = ?, passkey = ?, shortcode = ?, stkEnabled = ?,
           c2bEnabled = ?, updatedAt = ? WHERE id = ?`,
        [
          String(row.merchantType || 'BUY_GOODS'),
          row.tillNumber ? String(row.tillNumber) : null,
          row.paybillNumber ? String(row.paybillNumber) : null,
          row.accountReference ? String(row.accountReference) : null,
          String(row.environment || 'sandbox'),
          String(row.consumerKey || ''),
          String(row.consumerSecret || ''),
          String(row.passkey || ''),
          String(row.shortcode || ''),
          row.stkEnabled === false ? 0 : 1,
          row.c2bEnabled === false ? 0 : 1,
          nowIso(),
          existing.id,
        ],
      );
    } else {
      run(
        `INSERT INTO "MpesaConfig"
          (id, businessId, locationId, outletId, merchantType, tillNumber, paybillNumber, accountReference,
           environment, consumerKey, consumerSecret, passkey, shortcode, stkEnabled, c2bEnabled, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          String(row.id || randomUUID()),
          getBusinessId(),
          getLocationId(),
          getOutletId(),
          String(row.merchantType || 'BUY_GOODS'),
          row.tillNumber ? String(row.tillNumber) : null,
          row.paybillNumber ? String(row.paybillNumber) : null,
          row.accountReference ? String(row.accountReference) : null,
          String(row.environment || 'sandbox'),
          String(row.consumerKey || ''),
          String(row.consumerSecret || ''),
          String(row.passkey || ''),
          String(row.shortcode || ''),
          row.stkEnabled === false ? 0 : 1,
          row.c2bEnabled === false ? 0 : 1,
          nowIso(),
          nowIso(),
        ],
      );
    }
  }
}

function applyBusinessSetup(setup: any) {
  if (!setup) return;
  const patch: Record<string, any> = {};
  for (const [key, value] of Object.entries(setup)) {
    if (value === undefined || value === null || value === '') continue;
    if (['businessName', 'name', 'locationId', 'outletId'].includes(key)) continue;
    patch[key] = value;
  }
  if (Object.keys(patch).length) updateBusinessSettings(patch);
  const name = setup.businessName || setup.name;
  if (name) {
    run('UPDATE "Business" SET name = ?, updatedAt = ? WHERE id = ?', [String(name), nowIso(), getBusinessId()]);
  }
  if (setup.kraPin || setup.etimsPin) {
    run('UPDATE "Business" SET kraPin = ?, updatedAt = ? WHERE id = ?', [
      String(setup.kraPin || setup.etimsPin),
      nowIso(),
      getBusinessId(),
    ]);
  }
}

export async function pullChanges() {
  const config = loadConfig();
  if (!isLinked()) throw new Error('Link this POS to a backoffice first.');
  const since = encodeURIComponent(config.lastPullAt || '1970-01-01T00:00:00.000Z');
  const cloudOutlet = encodeURIComponent(config.cloudOutletId || '');
  const cloudLocation = encodeURIComponent(config.cloudLocationId || '');
  const data = await request(
    'GET',
    `/api/sync/delta?since=${since}&outletId=${cloudOutlet}&locationId=${cloudLocation}`,
  );
  const payload = data?.data || {};

  tx(() => {
    applyUsers(payload.users || []);
    applyProducts(payload.products || []);
    applyStoreLocations(payload.storeLocations || []);
    applyInventory(payload.inventory || []);
    applyMovements(payload.stockMovements || []);
    applyCustomers(payload.customers || []);
    applySuppliers(payload.suppliers || []);
    applyMpesaConfigs(payload.mpesaConfigs || []);
    applyBusinessSetup(payload.businessSetup);
  });

  saveConfig({ lastPullAt: data.timestamp || nowIso(), lastError: null, lastSyncAt: nowIso() });
  return {
    users: (payload.users || []).length,
    products: (payload.products || []).length,
    inventory: (payload.inventory || []).length,
    movements: (payload.stockMovements || []).length,
    customers: (payload.customers || []).length,
    suppliers: (payload.suppliers || []).length,
    businessSetup: payload.businessSetup ? 1 : 0,
  };
}

// ---------------------------------------------------------------------------
// PUSH: send local changes to the cloud
// ---------------------------------------------------------------------------
export async function pushChanges() {
  const config = loadConfig();
  if (!isLinked()) throw new Error('Link this POS to a backoffice first.');
  const since = config.lastPushAt || '1970-01-01T00:00:00.000Z';

  const products = query<any>('SELECT * FROM "Product" WHERE updatedAt > ?', [since]).map((product) => ({
    id: product.id,
    sku: product.sku,
    barcode: product.barcode,
    name: product.name,
    category: product.category,
    price: Number(product.price || 0),
    costPrice: Number(product.costPrice || 0),
    taxRate: Number(product.taxRate ?? 16),
    updatedAt: product.updatedAt,
  }));

  const stockMovements = query<any>('SELECT * FROM "StockMovement" WHERE updatedAt > ?', [since]);
  const users = query<any>('SELECT * FROM "User" WHERE updatedAt > ?', [since]).map((user) => ({
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    updatedAt: user.updatedAt,
  }));
  const customers = query<any>('SELECT * FROM "Customer" WHERE updatedAt > ?', [since]);
  const suppliers = query<any>('SELECT * FROM "Supplier" WHERE updatedAt > ?', [since]);

  const receiptRows = query<any>('SELECT * FROM "Receipt" WHERE updatedAt > ?', [since]);
  const transactions = receiptRows.map((receipt) => {
    const items = query<any>('SELECT * FROM "ReceiptItem" WHERE receiptId = ?', [receipt.id]);
    return {
      id: receipt.id,
      totalAmount: Number(receipt.totalAmount || 0),
      paymentMethod: receipt.paymentMethod,
      customerPhone: receipt.customerPhone,
      mpesaCode: receipt.mpesaCode,
      status: receipt.status === 'VOIDED' ? 'CANCELLED' : receipt.status,
      timestamp: receipt.createdAt,
      updatedAt: receipt.updatedAt,
      items: items.map((item) => ({
        productName: item.productName,
        quantity: Number(item.quantity || 0),
        unitPrice: Number(item.unitPrice || 0),
        totalPrice: Number(item.totalPrice || 0),
      })),
    };
  });

  const business = one<any>('SELECT * FROM "Business" WHERE id = ?', [getBusinessId()]);
  const settings = getBusinessSettings();
  const businessSetup = {
    ...settings,
    businessName: business?.name,
    kraPin: business?.kraPin,
    locationId: config.cloudLocationId || undefined,
    outletId: config.cloudOutletId || undefined,
  };

  const data = await request('POST', '/api/sync/delta', {
    users,
    products,
    customers,
    suppliers,
    stockMovements,
    transactions,
    businessSetup,
    deletedOutletIds: [],
  });

  saveConfig({ lastPushAt: data.timestamp || nowIso(), lastError: null, lastSyncAt: nowIso() });
  return {
    users: users.length,
    products: products.length,
    transactions: transactions.length,
    movements: stockMovements.length,
    customers: customers.length,
    suppliers: suppliers.length,
    results: data?.results || null,
  };
}

// ---------------------------------------------------------------------------
// Full sync
// ---------------------------------------------------------------------------
export async function runSync(options: { direction?: 'both' | 'pull' | 'push' } = {}) {
  if (syncing) return { success: false, busy: true, message: 'A sync is already running.' };
  if (!isLinked()) {
    return { success: false, linked: false, message: 'This POS is not linked to a backoffice yet.' };
  }
  syncing = true;
  const started = Date.now();
  const direction = options.direction || 'both';
  try {
    const pulled = direction !== 'push' ? await pullChanges() : null;
    const pushed = direction !== 'pull' ? await pushChanges() : null;
    const summary = { direction, pulled, pushed, durationMs: Date.now() - started };
    logSync('MANUAL', 'SUCCESS', summary);
    return { success: true, ...summary };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    saveConfig({ lastError: message });
    logSync('MANUAL', 'FAILED', { message });
    return { success: false, message };
  } finally {
    syncing = false;
  }
}

export async function autoSyncTick() {
  const config = loadConfig();
  if (!config.autoSync) return;
  if (!isLinked()) return;
  if (syncing) return;
  syncing = true;
  try {
    await pullChanges();
    await pushChanges();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    saveConfig({ lastError: message });
    logSync('AUTO', 'FAILED', { message });
  } finally {
    syncing = false;
  }
}

export function isSyncing() {
  return syncing;
}
