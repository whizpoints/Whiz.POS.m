/**
 * Single-outlet WhizPoint POS schema.
 *
 * Quantities and stock are REAL so weighed goods (kg / litres) work alongside
 * counted units. Every table keeps the same core column names as the existing
 * local-server so the delta-sync payloads remain compatible with the cloud
 * backoffice.
 */
export const SCHEMA_SQL = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS "Business" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "kraPin" TEXT,
  "logoUrl" TEXT,
  "settings" TEXT DEFAULT '{}',
  "emailVerified" INTEGER NOT NULL DEFAULT 1,
  "setupComplete" INTEGER NOT NULL DEFAULT 1,
  "verificationToken" TEXT,
  "pairingCode" TEXT,
  "apiKey" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "Business_email_key" ON "Business"("email");
CREATE UNIQUE INDEX IF NOT EXISTS "Business_apiKey_key" ON "Business"("apiKey");
CREATE INDEX IF NOT EXISTS "Business_updatedAt_idx" ON "Business"("updatedAt");

CREATE TABLE IF NOT EXISTS "StoreLocation" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "businessId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "address" TEXT,
  "scopeId" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "StoreLocation_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "StoreLocation_businessId_idx" ON "StoreLocation"("businessId");
CREATE INDEX IF NOT EXISTS "StoreLocation_updatedAt_idx" ON "StoreLocation"("updatedAt");

CREATE TABLE IF NOT EXISTS "Outlet" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "businessId" TEXT NOT NULL,
  "locationId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "scopeId" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Outlet_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "Outlet_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "StoreLocation" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "Outlet_businessId_idx" ON "Outlet"("businessId");
CREATE INDEX IF NOT EXISTS "Outlet_locationId_idx" ON "Outlet"("locationId");
CREATE INDEX IF NOT EXISTS "Outlet_updatedAt_idx" ON "Outlet"("updatedAt");

CREATE TABLE IF NOT EXISTS "User" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "businessId" TEXT NOT NULL,
  "locationId" TEXT,
  "outletId" TEXT,
  "email" TEXT NOT NULL,
  "username" TEXT,
  "password" TEXT NOT NULL,
  "pin" TEXT,
  "pinHash" TEXT,
  "staffCardTokenHash" TEXT,
  "staffCardIssuedAt" DATETIME,
  "name" TEXT NOT NULL,
  "role" TEXT NOT NULL DEFAULT 'CASHIER',
  "isActive" INTEGER NOT NULL DEFAULT 1,
  "mustChangePin" INTEGER NOT NULL DEFAULT 0,
  "lastLoginAt" DATETIME,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "User_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "User_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "StoreLocation" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "User_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "Outlet" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "User_email_key" ON "User"("email");
CREATE UNIQUE INDEX IF NOT EXISTS "User_username_key" ON "User"("username") WHERE "username" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "User_businessId_idx" ON "User"("businessId");
CREATE INDEX IF NOT EXISTS "User_role_idx" ON "User"("role");
CREATE INDEX IF NOT EXISTS "User_outletId_idx" ON "User"("outletId");
CREATE INDEX IF NOT EXISTS "User_card_idx" ON "User"("staffCardTokenHash");
CREATE INDEX IF NOT EXISTS "User_updatedAt_idx" ON "User"("updatedAt");

CREATE TABLE IF NOT EXISTS "Category" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "businessId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Category_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "Category_businessId_idx" ON "Category"("businessId");
CREATE INDEX IF NOT EXISTS "Category_updatedAt_idx" ON "Category"("updatedAt");

CREATE TABLE IF NOT EXISTS "Product" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "businessId" TEXT NOT NULL,
  "sku" TEXT NOT NULL,
  "barcode" TEXT,
  "name" TEXT NOT NULL,
  "category" TEXT,
  "price" REAL NOT NULL,
  "costPrice" REAL,
  "taxRate" REAL NOT NULL DEFAULT 16.0,
  "reorderLevel" REAL NOT NULL DEFAULT 5,
  "unitLabel" TEXT NOT NULL DEFAULT 'pcs',
  "unitType" TEXT NOT NULL DEFAULT 'COUNT',
  "allowDecimal" INTEGER NOT NULL DEFAULT 0,
  "isActive" INTEGER NOT NULL DEFAULT 1,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Product_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "Product_sku_unique" ON "Product"("businessId","sku");
CREATE UNIQUE INDEX IF NOT EXISTS "Product_barcode_unique" ON "Product"("businessId","barcode") WHERE "barcode" IS NOT NULL AND "barcode" <> '';
CREATE INDEX IF NOT EXISTS "Product_businessId_idx" ON "Product"("businessId");
CREATE INDEX IF NOT EXISTS "Product_name_idx" ON "Product"("name");
CREATE INDEX IF NOT EXISTS "Product_updatedAt_idx" ON "Product"("updatedAt");

CREATE TABLE IF NOT EXISTS "ProductInventory" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "productId" TEXT NOT NULL,
  "locationId" TEXT NOT NULL,
  "outletId" TEXT,
  "scopeId" TEXT,
  "stock" REAL NOT NULL DEFAULT 0,
  "reorderLevel" REAL NOT NULL DEFAULT 5,
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProductInventory_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ProductInventory_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "StoreLocation" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "ProductInventory_productId_locationId_outletId_key" ON "ProductInventory"("productId","locationId","outletId");
CREATE INDEX IF NOT EXISTS "ProductInventory_productId_idx" ON "ProductInventory"("productId");
CREATE INDEX IF NOT EXISTS "ProductInventory_outletId_idx" ON "ProductInventory"("outletId");
CREATE INDEX IF NOT EXISTS "ProductInventory_updatedAt_idx" ON "ProductInventory"("updatedAt");

CREATE TABLE IF NOT EXISTS "StockMovement" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "businessId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "locationId" TEXT NOT NULL,
  "outletId" TEXT,
  "type" TEXT NOT NULL,
  "quantity" REAL NOT NULL DEFAULT 0,
  "unitCost" REAL,
  "reference" TEXT,
  "reason" TEXT,
  "userId" TEXT,
  "timestamp" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "StockMovement_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "StockMovement_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "StockMovement_businessId_idx" ON "StockMovement"("businessId");
CREATE INDEX IF NOT EXISTS "StockMovement_productId_idx" ON "StockMovement"("productId");
CREATE INDEX IF NOT EXISTS "StockMovement_type_idx" ON "StockMovement"("type");
CREATE INDEX IF NOT EXISTS "StockMovement_timestamp_idx" ON "StockMovement"("timestamp");
CREATE INDEX IF NOT EXISTS "StockMovement_updatedAt_idx" ON "StockMovement"("updatedAt");

CREATE TABLE IF NOT EXISTS "Receipt" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "businessId" TEXT NOT NULL,
  "locationId" TEXT,
  "outletId" TEXT,
  "receiptNumber" TEXT NOT NULL,
  "clientRef" TEXT,
  "totalAmount" REAL NOT NULL,
  "subtotal" REAL NOT NULL DEFAULT 0,
  "taxAmount" REAL NOT NULL DEFAULT 0,
  "amountTendered" REAL,
  "changeAmount" REAL,
  "paymentMethod" TEXT NOT NULL,
  "paymentReference" TEXT,
  "customerPhone" TEXT,
  "mpesaCode" TEXT,
  "splitPayments" TEXT,
  "mpesaCodes" TEXT,
  "status" TEXT NOT NULL DEFAULT 'COMPLETED',
  "cashierId" TEXT,
  "cashierName" TEXT,
  "voidedAt" DATETIME,
  "voidedBy" TEXT,
  "voidReason" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Receipt_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "Receipt_clientRef_key" ON "Receipt"("clientRef") WHERE "clientRef" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "Receipt_businessId_idx" ON "Receipt"("businessId");
CREATE INDEX IF NOT EXISTS "Receipt_receiptNumber_idx" ON "Receipt"("receiptNumber");
CREATE INDEX IF NOT EXISTS "Receipt_createdAt_idx" ON "Receipt"("createdAt");
CREATE INDEX IF NOT EXISTS "Receipt_status_idx" ON "Receipt"("status");
CREATE INDEX IF NOT EXISTS "Receipt_updatedAt_idx" ON "Receipt"("updatedAt");

CREATE TABLE IF NOT EXISTS "ReceiptItem" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "receiptId" TEXT NOT NULL,
  "productId" TEXT,
  "productName" TEXT NOT NULL,
  "quantity" REAL NOT NULL DEFAULT 1,
  "unitLabel" TEXT NOT NULL DEFAULT 'pcs',
  "unitPrice" REAL NOT NULL,
  "totalPrice" REAL NOT NULL,
  "taxRate" REAL NOT NULL DEFAULT 16,
  CONSTRAINT "ReceiptItem_receiptId_fkey" FOREIGN KEY ("receiptId") REFERENCES "Receipt" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "ReceiptItem_receiptId_idx" ON "ReceiptItem"("receiptId");
CREATE INDEX IF NOT EXISTS "ReceiptItem_productId_idx" ON "ReceiptItem"("productId");

CREATE TABLE IF NOT EXISTS "Customer" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "businessId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "phone" TEXT,
  "email" TEXT,
  "loyaltyPoints" INTEGER NOT NULL DEFAULT 0,
  "totalSpent" REAL NOT NULL DEFAULT 0,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Customer_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "Customer_businessId_idx" ON "Customer"("businessId");
CREATE INDEX IF NOT EXISTS "Customer_phone_idx" ON "Customer"("phone");
CREATE INDEX IF NOT EXISTS "Customer_updatedAt_idx" ON "Customer"("updatedAt");

CREATE TABLE IF NOT EXISTS "Supplier" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "businessId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "contact" TEXT,
  "phone" TEXT,
  "email" TEXT,
  "address" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Supplier_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "Supplier_businessId_idx" ON "Supplier"("businessId");
CREATE INDEX IF NOT EXISTS "Supplier_updatedAt_idx" ON "Supplier"("updatedAt");

CREATE TABLE IF NOT EXISTS "MpesaConfig" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "businessId" TEXT NOT NULL,
  "locationId" TEXT,
  "outletId" TEXT,
  "merchantType" TEXT NOT NULL DEFAULT 'BUY_GOODS',
  "tillNumber" TEXT,
  "paybillNumber" TEXT,
  "accountReference" TEXT,
  "environment" TEXT NOT NULL DEFAULT 'sandbox',
  "consumerKey" TEXT NOT NULL DEFAULT '',
  "consumerSecret" TEXT NOT NULL DEFAULT '',
  "passkey" TEXT NOT NULL DEFAULT '',
  "shortcode" TEXT NOT NULL DEFAULT '',
  "initiatorName" TEXT,
  "initiatorPassword" TEXT,
  "stkEnabled" INTEGER NOT NULL DEFAULT 1,
  "c2bEnabled" INTEGER NOT NULL DEFAULT 1,
  "certificateBase64" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MpesaConfig_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "MpesaConfig_businessId_idx" ON "MpesaConfig"("businessId");
CREATE INDEX IF NOT EXISTS "MpesaConfig_updatedAt_idx" ON "MpesaConfig"("updatedAt");

CREATE TABLE IF NOT EXISTS "MpesaTransaction" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "businessId" TEXT NOT NULL,
  "locationId" TEXT,
  "outletId" TEXT,
  "transactionId" TEXT NOT NULL,
  "amount" REAL NOT NULL,
  "phoneNumber" TEXT NOT NULL,
  "customerName" TEXT,
  "status" TEXT NOT NULL DEFAULT 'UNLINKED',
  "isEnriched" INTEGER NOT NULL DEFAULT 0,
  "receiptId" TEXT,
  "rawPayload" TEXT,
  "timestamp" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MpesaTransaction_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "MpesaTransaction_transactionId_key" ON "MpesaTransaction"("transactionId");
CREATE INDEX IF NOT EXISTS "MpesaTransaction_businessId_idx" ON "MpesaTransaction"("businessId");
CREATE INDEX IF NOT EXISTS "MpesaTransaction_timestamp_idx" ON "MpesaTransaction"("timestamp");
CREATE INDEX IF NOT EXISTS "MpesaTransaction_updatedAt_idx" ON "MpesaTransaction"("updatedAt");

CREATE TABLE IF NOT EXISTS "StkRequest" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "businessId" TEXT NOT NULL,
  "outletId" TEXT,
  "checkoutRequestId" TEXT,
  "merchantRequestId" TEXT,
  "phone" TEXT NOT NULL,
  "amount" REAL NOT NULL,
  "accountReference" TEXT,
  "receiptRef" TEXT,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "resultCode" TEXT,
  "resultDesc" TEXT,
  "mpesaReceipt" TEXT,
  "rawPayload" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "StkRequest_checkoutRequestId_key" ON "StkRequest"("checkoutRequestId") WHERE "checkoutRequestId" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "StkRequest_status_idx" ON "StkRequest"("status");
CREATE INDEX IF NOT EXISTS "StkRequest_createdAt_idx" ON "StkRequest"("createdAt");

CREATE TABLE IF NOT EXISTS "AuditLog" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "businessId" TEXT NOT NULL,
  "outletId" TEXT,
  "action" TEXT NOT NULL,
  "entityType" TEXT,
  "entityId" TEXT,
  "productId" TEXT,
  "productName" TEXT,
  "quantity" REAL,
  "amount" REAL,
  "reason" TEXT,
  "cashierId" TEXT,
  "cashierName" TEXT,
  "managerId" TEXT,
  "managerName" TEXT,
  "managerRole" TEXT,
  "metadata" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "AuditLog_action_idx" ON "AuditLog"("action");
CREATE INDEX IF NOT EXISTS "AuditLog_managerId_idx" ON "AuditLog"("managerId");
CREATE INDEX IF NOT EXISTS "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");

CREATE TABLE IF NOT EXISTS "Counter" (
  "key" TEXT NOT NULL PRIMARY KEY,
  "value" INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS "SyncLog" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "businessId" TEXT NOT NULL,
  "outletId" TEXT,
  "terminal" TEXT NOT NULL DEFAULT 'standalone',
  "type" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "details" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "SyncLog_type_idx" ON "SyncLog"("type");
CREATE INDEX IF NOT EXISTS "SyncLog_createdAt_idx" ON "SyncLog"("createdAt");

CREATE TABLE IF NOT EXISTS "SavedDocument" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "businessId" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "date" DATETIME NOT NULL,
  "dueDate" DATETIME,
  "customerName" TEXT NOT NULL,
  "customerEmail" TEXT,
  "customerPhone" TEXT,
  "customerAddress" TEXT,
  "items" TEXT NOT NULL,
  "subtotal" REAL NOT NULL DEFAULT 0,
  "tax" REAL NOT NULL DEFAULT 0,
  "total" REAL NOT NULL DEFAULT 0,
  "notes" TEXT,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "metadata" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SavedDocument_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "SavedDocument_businessId_idx" ON "SavedDocument"("businessId");
CREATE INDEX IF NOT EXISTS "SavedDocument_updatedAt_idx" ON "SavedDocument"("updatedAt");

-- ---------------------------------------------------------------------------
-- updatedAt triggers (ISO-8601, required by delta sync comparisons)
-- ---------------------------------------------------------------------------
CREATE TRIGGER IF NOT EXISTS "Business_after_update" AFTER UPDATE ON "Business"
BEGIN UPDATE "Business" SET updatedAt = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = NEW.id; END;
CREATE TRIGGER IF NOT EXISTS "StoreLocation_after_update" AFTER UPDATE ON "StoreLocation"
BEGIN UPDATE "StoreLocation" SET updatedAt = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = NEW.id; END;
CREATE TRIGGER IF NOT EXISTS "Outlet_after_update" AFTER UPDATE ON "Outlet"
BEGIN UPDATE "Outlet" SET updatedAt = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = NEW.id; END;
CREATE TRIGGER IF NOT EXISTS "User_after_update" AFTER UPDATE ON "User"
BEGIN UPDATE "User" SET updatedAt = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = NEW.id; END;
CREATE TRIGGER IF NOT EXISTS "Category_after_update" AFTER UPDATE ON "Category"
BEGIN UPDATE "Category" SET updatedAt = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = NEW.id; END;
CREATE TRIGGER IF NOT EXISTS "Product_after_update" AFTER UPDATE ON "Product"
BEGIN UPDATE "Product" SET updatedAt = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = NEW.id; END;
CREATE TRIGGER IF NOT EXISTS "ProductInventory_after_update" AFTER UPDATE ON "ProductInventory"
BEGIN UPDATE "ProductInventory" SET updatedAt = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = NEW.id; END;
CREATE TRIGGER IF NOT EXISTS "StockMovement_after_update" AFTER UPDATE ON "StockMovement"
BEGIN UPDATE "StockMovement" SET updatedAt = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = NEW.id; END;
CREATE TRIGGER IF NOT EXISTS "Receipt_after_update" AFTER UPDATE ON "Receipt"
BEGIN UPDATE "Receipt" SET updatedAt = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = NEW.id; END;
CREATE TRIGGER IF NOT EXISTS "Customer_after_update" AFTER UPDATE ON "Customer"
BEGIN UPDATE "Customer" SET updatedAt = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = NEW.id; END;
CREATE TRIGGER IF NOT EXISTS "Supplier_after_update" AFTER UPDATE ON "Supplier"
BEGIN UPDATE "Supplier" SET updatedAt = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = NEW.id; END;
CREATE TRIGGER IF NOT EXISTS "MpesaConfig_after_update" AFTER UPDATE ON "MpesaConfig"
BEGIN UPDATE "MpesaConfig" SET updatedAt = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = NEW.id; END;
CREATE TRIGGER IF NOT EXISTS "MpesaTransaction_after_update" AFTER UPDATE ON "MpesaTransaction"
BEGIN UPDATE "MpesaTransaction" SET updatedAt = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = NEW.id; END;
CREATE TRIGGER IF NOT EXISTS "AuditLog_after_update" AFTER UPDATE ON "AuditLog"
BEGIN UPDATE "AuditLog" SET updatedAt = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = NEW.id; END;
CREATE TRIGGER IF NOT EXISTS "SyncLog_after_update" AFTER UPDATE ON "SyncLog"
BEGIN UPDATE "SyncLog" SET updatedAt = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = NEW.id; END;
CREATE TRIGGER IF NOT EXISTS "SavedDocument_after_update" AFTER UPDATE ON "SavedDocument"
BEGIN UPDATE "SavedDocument" SET updatedAt = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = NEW.id; END;
`;
