import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

/**
 * First-run data. Gives a tester everything needed immediately:
 *  - Admin / Manager / Cashier logins (PIN + password)
 *  - Six supermarket products, including weighed kg and litre items
 *  - Categories, a supplier, a customer and opening stock movements
 */

const BUSINESS_ID = 'biz-standalone-1';
const LOCATION_ID = 'loc-1';
const OUTLET_ID = '1';

function isoNow() {
  return new Date().toISOString();
}

function pinHash(pin: string) {
  return bcrypt.hashSync(pin, 10);
}

function passwordHash(password: string) {
  return bcrypt.hashSync(password, 10);
}

type SeedProduct = {
  id: string;
  sku: string;
  barcode: string;
  name: string;
  category: string;
  price: number;
  cost: number;
  unitLabel: string;
  unitType: string;
  allowDecimal: 0 | 1;
  stock: number;
  reorder: number;
};

const PRODUCTS: SeedProduct[] = [
  {
    id: 'prod-maize-2kg',
    sku: 'SKU-0001',
    barcode: '6161100000011',
    name: 'Maize Flour 2kg',
    category: 'Groceries',
    price: 220,
    cost: 188,
    unitLabel: 'pcs',
    unitType: 'COUNT',
    allowDecimal: 0,
    stock: 48,
    reorder: 10,
  },
  {
    id: 'prod-sugar-loose',
    sku: 'SKU-0002',
    barcode: '6161100000028',
    name: 'Sugar (Loose)',
    category: 'Groceries',
    price: 180,
    cost: 150,
    unitLabel: 'kg',
    unitType: 'WEIGHT',
    allowDecimal: 1,
    stock: 55.5,
    reorder: 15,
  },
  {
    id: 'prod-milk-500ml',
    sku: 'SKU-0003',
    barcode: '6161100000035',
    name: 'Fresh Milk 500ml',
    category: 'Dairy',
    price: 65,
    cost: 52,
    unitLabel: 'pcs',
    unitType: 'COUNT',
    allowDecimal: 0,
    stock: 72,
    reorder: 24,
  },
  {
    id: 'prod-oil-1l',
    sku: 'SKU-0004',
    barcode: '6161100000042',
    name: 'Cooking Oil 1L',
    category: 'Groceries',
    price: 320,
    cost: 275,
    unitLabel: 'pcs',
    unitType: 'COUNT',
    allowDecimal: 0,
    stock: 36,
    reorder: 12,
  },
  {
    id: 'prod-bread-400g',
    sku: 'SKU-0005',
    barcode: '6161100000059',
    name: 'White Bread 400g',
    category: 'Bakery',
    price: 60,
    cost: 48,
    unitLabel: 'pcs',
    unitType: 'COUNT',
    allowDecimal: 0,
    stock: 40,
    reorder: 12,
  },
  {
    id: 'prod-rice-loose',
    sku: 'SKU-0006',
    barcode: '6161100000066',
    name: 'Rice (Loose)',
    category: 'Groceries',
    price: 165,
    cost: 135,
    unitLabel: 'kg',
    unitType: 'WEIGHT',
    allowDecimal: 1,
    stock: 80.25,
    reorder: 20,
  },
  {
    id: 'prod-salt-1kg',
    sku: 'SKU-0007',
    barcode: '6161100000073',
    name: 'Table Salt 1kg',
    category: 'Groceries',
    price: 35,
    cost: 24,
    unitLabel: 'pcs',
    unitType: 'COUNT',
    allowDecimal: 0,
    stock: 90,
    reorder: 20,
  },
];

export function seedDatabase(sqliteDb: DatabaseSync) {
  const existing = sqliteDb.prepare('SELECT COUNT(*) AS count FROM "Business"').get() as any;
  if (Number(existing?.count || 0) > 0) return;

  const now = isoNow();
  const settings = {
    phone: '+254 700 000 000',
    address: 'Shop 4, Market Street, Nairobi',
    businessInfo: 'Your neighbourhood supermarket.',
    currency: 'KES',
    vatRate: 16,
    receiptFooter: 'Thank you for shopping with us!',
    servedBy: 'Cashier',
    printerName: '',
    silentPrint: false,
    autoSync: true,
    allowNegativeStock: false,
    mpesaSimulate: true,
    loyaltyEnabled: false,
  };

  sqliteDb
    .prepare(
      `INSERT INTO "Business" (id, name, email, kraPin, settings, emailVerified, setupComplete, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, 1, 1, ?, ?)`,
    )
    .run(
      BUSINESS_ID,
      'WhizPoint Supermarket',
      'admin@whizpoint.local',
      'P051234567X',
      JSON.stringify(settings),
      now,
      now,
    );

  sqliteDb
    .prepare(
      `INSERT INTO "StoreLocation" (id, businessId, name, address, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(LOCATION_ID, BUSINESS_ID, 'Main Store', 'Shop 4, Market Street, Nairobi', now, now);

  sqliteDb
    .prepare(
      `INSERT INTO "Outlet" (id, businessId, locationId, name, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(OUTLET_ID, BUSINESS_ID, LOCATION_ID, 'Main Outlet', now, now);

  const users = [
    {
      id: 'user-admin',
      username: 'admin',
      email: 'admin@whizpoint.local',
      name: 'System Admin',
      role: 'ADMIN',
      pin: '1234',
      password: 'Admin@1234',
      mustChangePin: 1,
    },
    {
      id: 'user-manager',
      username: 'manager',
      email: 'manager@whizpoint.local',
      name: 'Mary Manager',
      role: 'MANAGER',
      pin: '4321',
      password: 'Manager@1234',
      mustChangePin: 1,
    },
    {
      id: 'user-cashier',
      username: 'cashier',
      email: 'cashier@whizpoint.local',
      name: 'John Cashier',
      role: 'CASHIER',
      pin: '1111',
      password: 'Cashier@1234',
      mustChangePin: 1,
    },
  ];

  const insertUser = sqliteDb.prepare(
    `INSERT INTO "User"
      (id, businessId, locationId, outletId, email, username, password, pin, pinHash, name, role,
       isActive, mustChangePin, lastLoginAt, createdAt, updatedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 1, ?, NULL, ?, ?)`,
  );
  for (const user of users) {
    insertUser.run(
      user.id,
      BUSINESS_ID,
      LOCATION_ID,
      OUTLET_ID,
      user.email,
      user.username,
      passwordHash(user.password),
      pinHash(user.pin),
      user.name,
      user.role,
      user.mustChangePin,
      now,
      now,
    );
  }

  const categories = ['Groceries', 'Dairy', 'Bakery', 'Household', 'Beverages'];
  const insertCategory = sqliteDb.prepare(
    `INSERT INTO "Category" (id, businessId, name, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?)`,
  );
  for (const name of categories) {
    insertCategory.run(crypto.randomUUID(), BUSINESS_ID, name, now, now);
  }

  const insertProduct = sqliteDb.prepare(
    `INSERT INTO "Product"
      (id, businessId, sku, barcode, name, category, price, costPrice, taxRate, reorderLevel,
       unitLabel, unitType, allowDecimal, isActive, createdAt, updatedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 16, ?, ?, ?, ?, 1, ?, ?)`,
  );
  const insertInventory = sqliteDb.prepare(
    `INSERT INTO "ProductInventory"
      (id, productId, locationId, outletId, stock, reorderLevel, updatedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertMovement = sqliteDb.prepare(
    `INSERT INTO "StockMovement"
      (id, businessId, productId, locationId, outletId, type, quantity, unitCost, reference, reason, userId, timestamp, updatedAt)
     VALUES (?, ?, ?, ?, ?, 'INITIAL', ?, ?, 'OPENING-STOCK', 'Opening stock seeded on first run', 'user-admin', ?, ?)`,
  );

  for (const product of PRODUCTS) {
    insertProduct.run(
      product.id,
      BUSINESS_ID,
      product.sku,
      product.barcode,
      product.name,
      product.category,
      product.price,
      product.cost,
      product.reorder,
      product.unitLabel,
      product.unitType,
      product.allowDecimal,
      now,
      now,
    );
    insertInventory.run(
      crypto.randomUUID(),
      product.id,
      LOCATION_ID,
      OUTLET_ID,
      product.stock,
      product.reorder,
      now,
    );
    insertMovement.run(
      crypto.randomUUID(),
      BUSINESS_ID,
      product.id,
      LOCATION_ID,
      OUTLET_ID,
      product.stock,
      product.cost,
      now,
      now,
    );
  }

  const insertSupplier = sqliteDb.prepare(
    `INSERT INTO "Supplier" (id, businessId, name, contact, phone, email, address, createdAt, updatedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  insertSupplier.run(
    'supplier-brookside',
    BUSINESS_ID,
    'Brookside Dairy',
    'Agent',
    '+254 700 111 222',
    'orders@brookside.example',
    'Nairobi',
    now,
    now,
  );
  insertSupplier.run(
    'supplier-millers',
    BUSINESS_ID,
    'Kenya Millers',
    'Agent',
    '+254 700 333 444',
    'orders@millers.example',
    'Nairobi',
    now,
    now,
  );

  sqliteDb
    .prepare(
      `INSERT INTO "Customer" (id, businessId, name, phone, email, loyaltyPoints, totalSpent, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?)`,
    )
    .run('customer-walkin', BUSINESS_ID, 'Walk-in Customer', null, null, now, now);

  console.log('[seed] Standalone POS demo data created (admin PIN 1234 / manager PIN 4321 / cashier PIN 1111).');
}
