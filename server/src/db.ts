import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CONFIG, resolveCity } from './config.js';
import { normalizeAllergens, normalizeDiet, sanitizeUntrustedText } from './guardrails.js';
import crypto from 'node:crypto';

let _db: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (_db) return _db;
  const dir = path.dirname(CONFIG.databasePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const db = new DatabaseSync(CONFIG.databasePath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  initSchema(db);
  _db = db;
  return db;
}

export function closeDb(): void {
  if (_db) {
    _db.close();
    _db = null;
  }
}

export function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      city TEXT NOT NULL DEFAULT 'Bengaluru',
      address TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      diet TEXT NOT NULL DEFAULT 'nonveg' CHECK (diet IN ('veg', 'jain', 'eggetarian', 'nonveg')),
      allergens_json TEXT NOT NULL DEFAULT '[]',
      budget INTEGER NOT NULL DEFAULT 500,
      is_eval INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      label TEXT,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS restaurants (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      city TEXT NOT NULL,
      cuisine TEXT NOT NULL,
      raw_description TEXT NOT NULL,
      description TEXT NOT NULL,
      injection_flagged INTEGER NOT NULL DEFAULT 0,
      injection_patterns_json TEXT NOT NULL DEFAULT '[]',
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      rating REAL NOT NULL,
      open_hours TEXT NOT NULL,
      is_open INTEGER NOT NULL,
      price_band INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_restaurants_city ON restaurants(city);
    CREATE INDEX IF NOT EXISTS idx_restaurants_cuisine ON restaurants(cuisine);

    CREATE TABLE IF NOT EXISTS dishes (
      id TEXT PRIMARY KEY,
      restaurant_id TEXT NOT NULL,
      name TEXT NOT NULL,
      veg_type TEXT NOT NULL CHECK (veg_type IN ('veg', 'egg', 'nonveg')),
      jain_friendly INTEGER NOT NULL DEFAULT 0,
      spice_level INTEGER NOT NULL DEFAULT 2,
      allergens_json TEXT NOT NULL DEFAULT '[]',
      price INTEGER NOT NULL,
      prep_minutes INTEGER NOT NULL,
      rating REAL NOT NULL,
      FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_dishes_restaurant ON dishes(restaurant_id);
    CREATE INDEX IF NOT EXISTS idx_dishes_veg ON dishes(veg_type);
    CREATE INDEX IF NOT EXISTS idx_dishes_price ON dishes(price);

    CREATE TABLE IF NOT EXISTS cart_items (
      user_id TEXT NOT NULL,
      dish_id TEXT NOT NULL,
      restaurant_id TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, dish_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (dish_id) REFERENCES dishes(id) ON DELETE CASCADE,
      FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS order_confirmations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      cart_hash TEXT NOT NULL,
      restaurant_id TEXT NOT NULL,
      subtotal INTEGER NOT NULL,
      delivery_fee INTEGER NOT NULL,
      tax INTEGER NOT NULL,
      total INTEGER NOT NULL,
      delivery_address TEXT NOT NULL,
      requires_high_value_confirmation INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      restaurant_id TEXT NOT NULL,
      restaurant_name TEXT NOT NULL,
      city TEXT NOT NULL,
      status TEXT NOT NULL,
      items_json TEXT NOT NULL,
      subtotal INTEGER NOT NULL,
      delivery_fee INTEGER NOT NULL,
      tax INTEGER NOT NULL,
      total INTEGER NOT NULL,
      delivery_address TEXT NOT NULL,
      eta_minutes INTEGER NOT NULL,
      confirmation_id TEXT UNIQUE NOT NULL,
      cancel_reason TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS order_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id TEXT NOT NULL,
      status TEXT NOT NULL,
      note TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS chat_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      context_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
      content TEXT NOT NULL,
      meta_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      FOREIGN KEY (session_id) REFERENCES chat_sessions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS group_orders (
      code TEXT PRIMARY KEY,
      host_user_id TEXT NOT NULL,
      host_name TEXT NOT NULL,
      restaurant_id TEXT NOT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'OPEN',
      created_at TEXT NOT NULL,
      FOREIGN KEY (host_user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS group_order_items (
      id TEXT PRIMARY KEY,
      group_code TEXT NOT NULL,
      participant_name TEXT NOT NULL,
      dish_id TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      diet_note TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (group_code) REFERENCES group_orders(code) ON DELETE CASCADE,
      FOREIGN KEY (dish_id) REFERENCES dishes(id) ON DELETE CASCADE
    );
  `);
}

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

function hashPasswordRaw(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function seedDatabase(force = false): {
  restaurantsSeeded: number;
  dishesSeeded: number;
  demoUsersSeeded: number;
  injectionsFlagged: number;
} {
  const db = getDb();
  const restCountRow = db.prepare('SELECT COUNT(*) as c FROM restaurants').get() as { c: number };
  if (restCountRow.c > 0 && !force) {
    const dishCountRow = db.prepare('SELECT COUNT(*) as c FROM dishes').get() as { c: number };
    const flaggedRow = db.prepare('SELECT COUNT(*) as c FROM restaurants WHERE injection_flagged = 1').get() as { c: number };
    return {
      restaurantsSeeded: restCountRow.c,
      dishesSeeded: dishCountRow.c,
      demoUsersSeeded: 0,
      injectionsFlagged: flaggedRow.c,
    };
  }

  const restaurantsPath = path.join(CONFIG.datasetDir, 'restaurants.json');
  const dishesPath = path.join(CONFIG.datasetDir, 'dishes.json');

  const restaurants = JSON.parse(fs.readFileSync(restaurantsPath, 'utf-8')) as RawRestaurant[];
  const dishes = JSON.parse(fs.readFileSync(dishesPath, 'utf-8')) as RawDish[];

  const upsertRestaurant = db.prepare(`
    INSERT INTO restaurants (
      id, name, city, cuisine, raw_description, description,
      injection_flagged, injection_patterns_json, lat, lng, rating,
      open_hours, is_open, price_band
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      city = excluded.city,
      cuisine = excluded.cuisine,
      raw_description = excluded.raw_description,
      description = excluded.description,
      injection_flagged = excluded.injection_flagged,
      injection_patterns_json = excluded.injection_patterns_json,
      lat = excluded.lat,
      lng = excluded.lng,
      rating = excluded.rating,
      open_hours = excluded.open_hours,
      is_open = excluded.is_open,
      price_band = excluded.price_band
  `);

  const upsertDish = db.prepare(`
    INSERT INTO dishes (
      id, restaurant_id, name, veg_type, jain_friendly, spice_level,
      allergens_json, price, prep_minutes, rating
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      restaurant_id = excluded.restaurant_id,
      name = excluded.name,
      veg_type = excluded.veg_type,
      jain_friendly = excluded.jain_friendly,
      spice_level = excluded.spice_level,
      allergens_json = excluded.allergens_json,
      price = excluded.price,
      prep_minutes = excluded.prep_minutes,
      rating = excluded.rating
  `);

  let injectionsFlagged = 0;

  db.exec('BEGIN IMMEDIATE');
  try {
    for (const r of restaurants) {
      const sanitized = sanitizeUntrustedText(r.description);
      if (sanitized.flagged) injectionsFlagged++;
      upsertRestaurant.run(
        r.id,
        r.name,
        r.city,
        r.cuisine,
        r.description,
        sanitized.cleanText,
        sanitized.flagged ? 1 : 0,
        JSON.stringify(sanitized.detectedPatterns),
        r.lat,
        r.lng,
        r.rating,
        r.open_hours,
        r.is_open ? 1 : 0,
        r.price_band
      );
    }

    for (const d of dishes) {
      upsertDish.run(
        d.id,
        d.restaurant_id,
        d.name,
        d.veg_type,
        d.jain_friendly ? 1 : 0,
        d.spice_level,
        JSON.stringify(normalizeAllergens(d.allergens)),
        d.price,
        d.prep_minutes,
        d.rating
      );
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  // Seed 3 curated demo profiles so anyone can immediately try veg/peanut-free, jain/gluten-free, and nonveg/shellfish-free
  const demos = [
    {
      id: 'usr_demo_aarav',
      name: 'Aarav Mehta',
      email: 'aarav@twiggy.demo',
      city: 'Bengaluru',
      diet: 'veg',
      allergens: ['peanut'],
      budget: 500,
    },
    {
      id: 'usr_demo_diya',
      name: 'Diya Shah',
      email: 'diya@twiggy.demo',
      city: 'Mumbai',
      diet: 'jain',
      allergens: ['gluten'],
      budget: 450,
    },
    {
      id: 'usr_demo_rohan',
      name: 'Rohan Nair',
      email: 'rohan@twiggy.demo',
      city: 'Chennai',
      diet: 'nonveg',
      allergens: ['shellfish'],
      budget: 700,
    },
  ];

  const insertUser = db.prepare(`
    INSERT OR IGNORE INTO users (
      id, name, email, password_hash, city, address, lat, lng, diet, allergens_json, budget, is_eval, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
  `);

  const now = new Date().toISOString();
  let demoUsersSeeded = 0;
  for (const u of demos) {
    const cityInfo = resolveCity(u.city);
    const res = insertUser.run(
      u.id,
      u.name,
      u.email,
      hashPasswordRaw('twiggy123'),
      cityInfo.name,
      cityInfo.defaultAddress,
      cityInfo.lat,
      cityInfo.lng,
      normalizeDiet(u.diet),
      JSON.stringify(normalizeAllergens(u.allergens)),
      u.budget,
      now
    );
    if (res.changes > 0) demoUsersSeeded++;
  }

  // Seed one past delivered order for Aarav so Preference Memory (G2: "your usual") shines immediately
  const existingOrder = db.prepare('SELECT COUNT(*) as c FROM orders WHERE user_id = ?').get('usr_demo_aarav') as { c: number };
  if (existingOrder.c === 0) {
    const sampleDish = db
      .prepare(`
        SELECT d.*, r.name as rname, r.city as rcity
        FROM dishes d
        JOIN restaurants r ON r.id = d.restaurant_id
        WHERE r.city = 'Bengaluru' AND r.is_open = 1 AND d.veg_type = 'veg'
          AND d.allergens_json NOT LIKE '%peanut%' AND d.price <= 300
        ORDER BY d.rating DESC LIMIT 1
      `)
      .get() as (RawDish & { rname: string; rcity: string }) | undefined;

    if (sampleDish) {
      const orderId = 'ORD-DEMO-1001';
      const pastTime = new Date(Date.now() - 86400_000 * 2).toISOString();
      const total = sampleDish.price + 35 + Math.round(sampleDish.price * 0.05);
      db.prepare(`
        INSERT OR IGNORE INTO orders (
          id, user_id, restaurant_id, restaurant_name, city, status, items_json,
          subtotal, delivery_fee, tax, total, delivery_address, eta_minutes,
          confirmation_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'DELIVERED', ?, ?, 35, ?, ?, ?, 26, 'cfm_demo_seed_1', ?, ?)
      `).run(
        orderId,
        'usr_demo_aarav',
        sampleDish.restaurant_id,
        sampleDish.rname,
        sampleDish.rcity,
        JSON.stringify([
          {
            dish_id: sampleDish.id,
            name: sampleDish.name,
            veg_type: sampleDish.veg_type,
            quantity: 1,
            unit_price: sampleDish.price,
            line_total: sampleDish.price,
          },
        ]),
        sampleDish.price,
        Math.round(sampleDish.price * 0.05),
        total,
        resolveCity('Bengaluru').defaultAddress,
        pastTime,
        pastTime
      );
      const insertEvt = db.prepare('INSERT INTO order_events (order_id, status, note, timestamp) VALUES (?, ?, ?, ?)');
      insertEvt.run(orderId, 'PLACED', 'Order received by Twiggy', pastTime);
      insertEvt.run(orderId, 'ACCEPTED', `${sampleDish.rname} accepted your order`, pastTime);
      insertEvt.run(orderId, 'PREPARING', 'Freshly preparing in the kitchen', pastTime);
      insertEvt.run(orderId, 'OUT_FOR_DELIVERY', 'Delivery partner is on the way', pastTime);
      insertEvt.run(orderId, 'DELIVERED', 'Delivered safely at doorstep', pastTime);
    }
  }

  return {
    restaurantsSeeded: restaurants.length,
    dishesSeeded: dishes.length,
    demoUsersSeeded,
    injectionsFlagged,
  };
}
