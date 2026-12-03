// Database Manager supporting both Supabase (Production / Serverless) and Local fallback
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';

// In serverless environments like Vercel, filesystem is read-only except /tmp
const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);

let DatabaseSyncClass: any = null;
try {
  // Dynamically load node:sqlite only if supported and not in an incompatible runtime
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const nodeSqlite = require('node:sqlite');
  DatabaseSyncClass = nodeSqlite.DatabaseSync;
} catch {
  // node:sqlite not available in this environment
}

declare global {
  // eslint-disable-next-line no-var
  var __brewspace_db: any | undefined;
}

// Dummy statement for environments where SQLite is inactive
const noopStatement = {
  all: () => [],
  get: () => null,
  run: () => ({ changes: 0, lastInsertRowid: 0 })
};

const noopDb = {
  exec: () => {},
  prepare: () => noopStatement
};

export function getDb(): any {
  if (global.__brewspace_db) {
    return global.__brewspace_db;
  }

  // Never attempt to create /var/task/data on Vercel
  if (isServerless || !DatabaseSyncClass) {
    global.__brewspace_db = noopDb;
    return global.__brewspace_db;
  }

  try {
    const DB_PATH = path.join(process.cwd(), 'data', 'brewspace.db');
    const dataDir = path.dirname(DB_PATH);
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }

    const db = new DatabaseSyncClass(DB_PATH);
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA foreign_keys = ON;');
    initTables(db);
    global.__brewspace_db = db;
    return global.__brewspace_db;
  } catch (err) {
    console.warn('[DB] SQLite is not accessible, using fallback no-op db:', (err as any)?.message);
    global.__brewspace_db = noopDb;
    return global.__brewspace_db;
  }
}

export function hashPassword(password: string, salt: string | null = null) {
  if (!salt) {
    salt = crypto.randomBytes(16).toString('hex');
  }
  const hash = crypto.pbkdf2Sync(password, salt, 10000, 64, 'sha512').toString('hex');
  return { hash, salt };
}

export function verifyPassword(password: string, hash: string, salt: string) {
  if (!password || !hash) return false;

  // Standard 64-byte PBKDF2-SHA512 hex hash (128 hex characters)
  if (/^[a-f0-9]{128}$/i.test(hash) && salt) {
    const verifyHash = crypto.pbkdf2Sync(password, salt, 10000, 64, 'sha512').toString('hex');
    return crypto.timingSafeEqual(Buffer.from(verifyHash, 'utf8'), Buffer.from(hash.toLowerCase(), 'utf8'));
  }

  // Fallback for legacy unhashed seeded values in Supabase users table
  const inputBuf = Buffer.from(password, 'utf8');
  const hashBuf = Buffer.from(hash, 'utf8');
  if (inputBuf.length !== hashBuf.length) return false;
  return crypto.timingSafeEqual(inputBuf, hashBuf);
}

function initTables(db: any) {
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        salt TEXT NOT NULL,
        full_name TEXT NOT NULL,
        role TEXT CHECK(role IN ('admin', 'kasir')) NOT NULL DEFAULT 'kasir',
        status TEXT CHECK(status IN ('active', 'inactive')) NOT NULL DEFAULT 'active',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS categories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        slug TEXT UNIQUE NOT NULL,
        description TEXT,
        status TEXT CHECK(status IN ('active', 'inactive')) NOT NULL DEFAULT 'active',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS products (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        category_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        description TEXT,
        price INTEGER NOT NULL,
        stock INTEGER NOT NULL DEFAULT 0,
        min_stock INTEGER NOT NULL DEFAULT 5,
        image_url TEXT,
        status TEXT CHECK(status IN ('active', 'inactive')) NOT NULL DEFAULT 'active',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (category_id) REFERENCES categories (id)
      );

      CREATE TABLE IF NOT EXISTS transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        invoice_number TEXT UNIQUE NOT NULL,
        user_id INTEGER NOT NULL,
        cashier_name TEXT NOT NULL,
        subtotal INTEGER NOT NULL,
        tax INTEGER NOT NULL DEFAULT 0,
        discount INTEGER NOT NULL DEFAULT 0,
        total_amount INTEGER NOT NULL,
        cash_received INTEGER NOT NULL,
        change_amount INTEGER NOT NULL,
        payment_method TEXT NOT NULL DEFAULT 'cash',
        payment_status TEXT NOT NULL DEFAULT 'completed',
        customer_name TEXT,
        notes TEXT,
        cancel_reason TEXT,
        cancelled_at DATETIME,
        cancelled_by TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users (id)
      );

      CREATE TABLE IF NOT EXISTS transaction_details (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        transaction_id INTEGER NOT NULL,
        product_id INTEGER NOT NULL,
        product_name TEXT NOT NULL,
        category_name TEXT,
        price INTEGER NOT NULL,
        quantity INTEGER NOT NULL,
        subtotal INTEGER NOT NULL,
        FOREIGN KEY (transaction_id) REFERENCES transactions (id) ON DELETE CASCADE,
        FOREIGN KEY (product_id) REFERENCES products (id)
      );

      CREATE TABLE IF NOT EXISTS stock_movements (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id INTEGER NOT NULL,
        change_type TEXT CHECK(change_type IN ('sale', 'restock', 'adjustment', 'initial')) NOT NULL,
        quantity_change INTEGER NOT NULL,
        previous_stock INTEGER NOT NULL,
        current_stock INTEGER NOT NULL,
        reference_id TEXT,
        notes TEXT,
        created_by TEXT NOT NULL DEFAULT 'System',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (product_id) REFERENCES products (id)
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        username TEXT NOT NULL,
        role TEXT NOT NULL,
        full_name TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
      );
    `);

    try { db.exec('ALTER TABLE transactions ADD COLUMN cancel_reason TEXT;'); } catch (_) {}
    try { db.exec('ALTER TABLE transactions ADD COLUMN cancelled_at DATETIME;'); } catch (_) {}
    try { db.exec('ALTER TABLE transactions ADD COLUMN cancelled_by TEXT;'); } catch (_) {}
  } catch (e) {
    console.warn('[DB] initTables failed or skipped:', (e as any)?.message);
  }
}

// Lazy getter proxy for db export so importing db never throws at top-level
export const db = new Proxy({}, {
  get(_target, prop) {
    const realDb = getDb();
    const value = realDb[prop];
    return typeof value === 'function' ? value.bind(realDb) : value;
  }
}) as any;
