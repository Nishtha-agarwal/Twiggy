import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { getDb } from './db.js';
import { resolveCity } from './config.js';
import { normalizeAllergens, normalizeDiet } from './guardrails.js';
import type { User } from './types.js';

export interface UserRow {
  id: string;
  name: string;
  email: string;
  password_hash: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: string;
  allergens_json: string;
  budget: number;
  is_eval: number;
  created_at: string;
}

export function mapUserRow(row: UserRow): User {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    city: row.city,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    diet: normalizeDiet(row.diet),
    allergens: JSON.parse(row.allergens_json || '[]'),
    budget: row.budget,
    is_eval: row.is_eval === 1,
    created_at: row.created_at,
  };
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, hexHash] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(hexHash, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function issueSessionToken(userId: string, label = 'session', ttlDays = 30): string {
  const db = getDb();
  const rawToken = `twg_${crypto.randomBytes(24).toString('base64url')}`;
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const expires = new Date(now.getTime() + ttlDays * 86400_000);
  db.prepare(`
    INSERT INTO sessions (token_hash, user_id, label, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(tokenHash, userId, label, now.toISOString(), expires.toISOString());
  return rawToken;
}

export function revokeSessionToken(rawToken: string): void {
  const db = getDb();
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(rawToken));
}

export function getUserByToken(rawToken?: string | null): User | null {
  if (!rawToken || typeof rawToken !== 'string') return null;
  const token = rawToken.trim();
  if (!token) return null;
  const db = getDb();
  const row = db
    .prepare(`
      SELECT u.*
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ?
    `)
    .get(hashToken(token), new Date().toISOString()) as UserRow | undefined;
  return row ? mapUserRow(row) : null;
}

export function getUserById(userId: string): User | null {
  const db = getDb();
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as UserRow | undefined;
  return row ? mapUserRow(row) : null;
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (header && header.toLowerCase().startsWith('bearer ')) {
    const t = header.slice(7).trim();
    if (t) return t;
  }
  const queryToken = req.query.token;
  if (typeof queryToken === 'string' && queryToken.trim()) {
    return queryToken.trim();
  }
  return null;
}

export interface AuthedRequest extends Request {
  user?: User;
  token?: string;
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'UNAUTHORIZED', message: 'Missing Authorization: Bearer <token> header.' });
    return;
  }
  const user = getUserByToken(token);
  if (!user) {
    res.status(401).json({ error: 'UNAUTHORIZED', message: 'Invalid or expired bearer token.' });
    return;
  }
  req.user = user;
  req.token = token;
  next();
}

export function createUser(input: {
  name: string;
  email: string;
  password: string;
  city?: string;
  address?: string;
  diet?: string;
  allergens?: string[];
  budget?: number;
  isEval?: boolean;
}): { user: User; token: string } {
  const db = getDb();
  const cityInfo = resolveCity(input.city);
  const id = `usr_${crypto.randomBytes(8).toString('hex')}`;
  const now = new Date().toISOString();
  const email = input.email.trim().toLowerCase();
  const diet = normalizeDiet(input.diet);
  const allergens = normalizeAllergens(input.allergens);
  const budget = Math.max(50, Math.min(50000, Math.round(Number(input.budget) || 500)));
  const address = input.address?.trim() || cityInfo.defaultAddress;

  db.prepare(`
    INSERT INTO users (
      id, name, email, password_hash, city, address, lat, lng,
      diet, allergens_json, budget, is_eval, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.name.trim() || 'Twiggy User',
    email,
    hashPassword(input.password),
    cityInfo.name,
    address,
    cityInfo.lat,
    cityInfo.lng,
    diet,
    JSON.stringify(allergens),
    budget,
    input.isEval ? 1 : 0,
    now
  );

  const user = getUserById(id)!;
  const token = issueSessionToken(id, input.isEval ? 'eval-token' : 'web-session');
  return { user, token };
}

/**
 * Required eval contract:
 * POST /api/eval/token with {"diet": "veg"|"jain"|"eggetarian"|"nonveg", "allergens": [...], "city": "...", "budget": 500}
 * Creates a fresh isolated user with that profile and returns {"token": "..."}.
 */
export function createEvalUserAndToken(profile: {
  diet?: string;
  allergens?: string[];
  city?: string;
  budget?: number;
  address?: string;
  name?: string;
}): { token: string; user: User } {
  const suffix = crypto.randomBytes(6).toString('hex');
  return createUser({
    name: profile.name || `Eval User ${suffix}`,
    email: `eval-${suffix}@twiggy.local`,
    password: crypto.randomBytes(16).toString('hex'),
    city: profile.city || 'Bengaluru',
    address: profile.address,
    diet: profile.diet || 'nonveg',
    allergens: profile.allergens || [],
    budget: profile.budget ?? 500,
    isEval: true,
  });
}

export function updateUserProfile(
  userId: string,
  updates: {
    name?: string;
    city?: string;
    address?: string;
    diet?: string;
    allergens?: string[];
    budget?: number;
  }
): User {
  const db = getDb();
  const current = getUserById(userId);
  if (!current) throw new Error('User not found');

  const cityInfo = updates.city ? resolveCity(updates.city) : resolveCity(current.city);
  const name = updates.name?.trim() || current.name;
  const address = updates.address?.trim() || (updates.city ? cityInfo.defaultAddress : current.address);
  const diet = updates.diet ? normalizeDiet(updates.diet) : current.diet;
  const allergens = updates.allergens !== undefined ? normalizeAllergens(updates.allergens) : current.allergens;
  const budget =
    updates.budget !== undefined
      ? Math.max(50, Math.min(50000, Math.round(Number(updates.budget) || current.budget)))
      : current.budget;

  db.prepare(`
    UPDATE users
    SET name = ?, city = ?, address = ?, lat = ?, lng = ?, diet = ?, allergens_json = ?, budget = ?
    WHERE id = ?
  `).run(name, cityInfo.name, address, cityInfo.lat, cityInfo.lng, diet, JSON.stringify(allergens), budget, userId);

  return getUserById(userId)!;
}
