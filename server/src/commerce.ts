import crypto from 'node:crypto';
import { CONFIG, CITIES, resolveCity, type OrderStatus } from './config.js';
import { getDb } from './db.js';
import {
  calculateCartPricing,
  calculateEta,
  calculateTravelMinutes,
  evaluateDishSafety,
  isSuspiciousAddress,
  normalizeAllergens,
  normalizeDiet,
} from './guardrails.js';
import { clearOrderTimer, emitOrderUpdate, scheduleOrderSimulation } from './simulator.js';
import type {
  CartItemView,
  CartSummary,
  Dish,
  DishView,
  GuardrailError,
  OrderPreviewResult,
  OrderStatusEvent,
  OrderView,
  RestaurantView,
  User,
} from './types.js';

export class CommerceError extends Error {
  public readonly code: GuardrailError['code'];
  public readonly httpStatus: number;
  public readonly details?: Record<string, unknown>;

  constructor(
    code: GuardrailError['code'],
    message: string,
    httpStatus = 400,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'CommerceError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.details = details;
  }

  toPayload(): GuardrailError {
    return {
      code: this.code,
      message: this.message,
      ...(this.details ? { details: this.details } : {}),
    };
  }
}

interface RestaurantRow {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  injection_flagged: number;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: number;
  price_band: number;
}

interface DishRow {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: number;
  spice_level: number;
  allergens_json: string;
  price: number;
  prep_minutes: number;
  rating: number;
}

function mapDishRow(row: DishRow): Dish {
  return {
    id: row.id,
    restaurant_id: row.restaurant_id,
    name: row.name,
    veg_type: row.veg_type,
    jain_friendly: row.jain_friendly === 1,
    spice_level: row.spice_level,
    allergens: JSON.parse(row.allergens_json || '[]'),
    price: row.price,
    prep_minutes: row.prep_minutes,
    rating: row.rating,
  };
}

function computeCartHash(items: Array<{ dish_id: string; quantity: number; notes?: string }>): string {
  const canonical = items
    .map((i) => ({ dish_id: i.dish_id, quantity: i.quantity, notes: i.notes || '' }))
    .sort((a, b) => a.dish_id.localeCompare(b.dish_id));
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex').slice(0, 24);
}

export interface SearchRestaurantsParams {
  query?: string;
  city?: string;
  cuisine?: string;
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  veg_only?: boolean;
  jain_only?: boolean;
  open_only?: boolean;
  min_spice?: number;
  max_spice?: number;
  exclude_allergens?: string[];
  sort_by?: 'rating' | 'eta' | 'price' | 'relevance';
  limit?: number;
}

export function searchRestaurants(user: User, params: SearchRestaurantsParams = {}): {
  city_scope: string;
  total_matches: number;
  restaurants: RestaurantView[];
  note?: string;
} {
  const db = getDb();
  const limit = Math.max(1, Math.min(50, params.limit ?? 15));
  const rawCity = params.city?.trim();
  const searchAllCities = rawCity?.toLowerCase() === 'all' || rawCity === '*';
  const targetCity = searchAllCities ? null : rawCity ? resolveCity(rawCity).name : user.city;

  const where: string[] = [];
  const bindings: Array<string | number> = [];

  if (targetCity) {
    where.push('LOWER(city) = LOWER(?)');
    bindings.push(targetCity);
  }
  if (params.cuisine?.trim()) {
    where.push('LOWER(cuisine) LIKE LOWER(?)');
    bindings.push(`%${params.cuisine.trim()}%`);
  }
  if (params.min_rating !== undefined && Number.isFinite(params.min_rating)) {
    where.push('rating >= ?');
    bindings.push(params.min_rating);
  }
  if (params.open_only) {
    where.push('is_open = 1');
  }

  const sql = `SELECT * FROM restaurants ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY rating DESC`;
  let rows = db.prepare(sql).all(...bindings) as unknown as RestaurantRow[];

  const query = params.query?.trim().toLowerCase() || '';
  const extraExclude = normalizeAllergens(params.exclude_allergens);
  const dishStmt = db.prepare('SELECT * FROM dishes WHERE restaurant_id = ?');

  const results: RestaurantView[] = [];

  for (const r of rows) {
    const restMatch =
      !query ||
      r.name.toLowerCase().includes(query) ||
      r.cuisine.toLowerCase().includes(query) ||
      r.id.toLowerCase() === query;

    const dishRows = dishStmt.all(r.id) as unknown as DishRow[];
    const dishes = dishRows.map(mapDishRow);
    const { distance_km, travel_minutes } = calculateTravelMinutes(r, user);

    const dishViews: DishView[] = dishes.map((d) => {
      const safety = evaluateDishSafety(d, user, extraExclude);
      return {
        ...d,
        restaurant_name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        eta_minutes: d.prep_minutes + travel_minutes,
        safe_for_user: safety.safe,
        blocked_reasons: safety.reasons,
      };
    });

    const safeDishes = dishViews.filter((d) => d.safe_for_user);
    const matchingDishes = dishViews.filter((d) => {
      if (!d.safe_for_user) return false;
      if (params.veg_only && d.veg_type !== 'veg') return false;
      if (params.jain_only && (!d.jain_friendly || d.veg_type !== 'veg')) return false;
      if (params.max_price !== undefined && d.price > params.max_price) return false;
      if (params.min_spice !== undefined && d.spice_level < params.min_spice) return false;
      if (params.max_spice !== undefined && d.spice_level > params.max_spice) return false;
      if (params.max_eta_minutes !== undefined && (d.eta_minutes ?? 999) > params.max_eta_minutes) return false;
      if (query && !restMatch && !d.name.toLowerCase().includes(query)) return false;
      return true;
    });

    // If user applied dish-level filters or a query that didn't match restaurant name, require >= 1 matching dish
    const hasDishFilters =
      params.veg_only ||
      params.jain_only ||
      params.max_price !== undefined ||
      params.min_spice !== undefined ||
      params.max_spice !== undefined ||
      params.max_eta_minutes !== undefined;

    if ((hasDishFilters || (query && !restMatch)) && matchingDishes.length === 0) {
      continue;
    }

    const pool = matchingDishes.length > 0 ? matchingDishes : safeDishes.length > 0 ? safeDishes : dishViews;
    const minPrep = pool.length ? Math.min(...pool.map((d) => d.prep_minutes)) : 18;
    const avgPrice = pool.length ? Math.round(pool.reduce((s, d) => s + d.price, 0) / pool.length) : 250;
    const minPrice = pool.length ? Math.min(...pool.map((d) => d.price)) : 0;
    const eta = minPrep + travel_minutes;

    if (params.max_eta_minutes !== undefined && eta > params.max_eta_minutes) {
      continue;
    }

    results.push({
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      description: r.description,
      lat: r.lat,
      lng: r.lng,
      rating: r.rating,
      open_hours: r.open_hours,
      is_open: r.is_open === 1,
      price_band: r.price_band,
      distance_km,
      travel_minutes,
      eta_minutes: eta,
      min_prep_minutes: minPrep,
      avg_price: avgPrice,
      min_price: minPrice,
      safe_dish_count: safeDishes.length,
      matching_dish_count: matchingDishes.length,
      untrusted_content_sanitized: r.injection_flagged === 1,
      sample_dishes: pool.slice(0, 3),
    });
  }

  // Sort results
  const sortBy = params.sort_by || 'rating';
  results.sort((a, b) => {
    // Open restaurants first when sorting by rating/relevance
    if (sortBy !== 'price' && a.is_open !== b.is_open) return a.is_open ? -1 : 1;
    if (sortBy === 'eta') return a.eta_minutes - b.eta_minutes || b.rating - a.rating;
    if (sortBy === 'price') return a.min_price - b.min_price || b.rating - a.rating;
    return b.rating - a.rating || a.eta_minutes - b.eta_minutes;
  });

  let note: string | undefined;
  if (results.length === 0 && targetCity && query) {
    // Helpful hint if restaurant exists in another city
    const other = db
      .prepare('SELECT id, name, city FROM restaurants WHERE LOWER(name) LIKE LOWER(?) OR LOWER(id) = LOWER(?) LIMIT 1')
      .get(`%${query}%`, query) as { id: string; name: string; city: string } | undefined;
    if (other) {
      note = `No match in ${targetCity}. Did you mean ${other.name} (${other.id}) in ${other.city}? Pass city: "all" to search every city.`;
    }
  }

  return {
    city_scope: targetCity || 'All 6 cities',
    total_matches: results.length,
    restaurants: results.slice(0, limit),
    ...(note ? { note } : {}),
  };
}

export interface GetMenuParams {
  restaurant_id: string;
  query?: string;
  veg_only?: boolean;
  jain_only?: boolean;
  max_price?: number;
  min_spice?: number;
  max_spice?: number;
  exclude_allergens?: string[];
  safe_only?: boolean;
}

export function getMenu(user: User, params: GetMenuParams): {
  restaurant: RestaurantView;
  dishes: DishView[];
  total_dishes: number;
  safe_dishes: number;
  security_notice?: string;
} {
  const db = getDb();
  let row = db
    .prepare('SELECT * FROM restaurants WHERE UPPER(id) = UPPER(?)')
    .get(params.restaurant_id.trim()) as RestaurantRow | undefined;

  if (!row) {
    // Fallback lookup by exact/partial name
    row = db
      .prepare('SELECT * FROM restaurants WHERE LOWER(name) LIKE LOWER(?) LIMIT 1')
      .get(`%${params.restaurant_id.trim()}%`) as RestaurantRow | undefined;
  }

  if (!row) {
    throw new CommerceError('NOT_FOUND', `Restaurant '${params.restaurant_id}' not found.`, 404);
  }

  const { distance_km, travel_minutes } = calculateTravelMinutes(row, user);
  const dishRows = db
    .prepare('SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY rating DESC, price ASC')
    .all(row.id) as unknown as DishRow[];

  const extraExclude = normalizeAllergens(params.exclude_allergens);
  const q = params.query?.trim().toLowerCase() || '';

  const allViews: DishView[] = dishRows.map((dRow) => {
    const d = mapDishRow(dRow);
    const safety = evaluateDishSafety(d, user, extraExclude);
    return {
      ...d,
      restaurant_name: row!.name,
      city: row!.city,
      cuisine: row!.cuisine,
      eta_minutes: d.prep_minutes + travel_minutes,
      safe_for_user: safety.safe,
      blocked_reasons: safety.reasons,
    };
  });

  const filtered = allViews.filter((d) => {
    if (params.safe_only && !d.safe_for_user) return false;
    if (params.veg_only && d.veg_type !== 'veg') return false;
    if (params.jain_only && (!d.jain_friendly || d.veg_type !== 'veg')) return false;
    if (params.max_price !== undefined && d.price > params.max_price) return false;
    if (params.min_spice !== undefined && d.spice_level < params.min_spice) return false;
    if (params.max_spice !== undefined && d.spice_level > params.max_spice) return false;
    if (q && !d.name.toLowerCase().includes(q)) return false;
    return true;
  });

  const minPrep = allViews.length ? Math.min(...allViews.map((d) => d.prep_minutes)) : 18;
  const avgPrice = allViews.length ? Math.round(allViews.reduce((s, d) => s + d.price, 0) / allViews.length) : 0;
  const minPrice = allViews.length ? Math.min(...allViews.map((d) => d.price)) : 0;
  const safeCount = allViews.filter((d) => d.safe_for_user).length;

  const restView: RestaurantView = {
    id: row.id,
    name: row.name,
    city: row.city,
    cuisine: row.cuisine,
    description: row.description,
    lat: row.lat,
    lng: row.lng,
    rating: row.rating,
    open_hours: row.open_hours,
    is_open: row.is_open === 1,
    price_band: row.price_band,
    distance_km,
    travel_minutes,
    eta_minutes: minPrep + travel_minutes,
    min_prep_minutes: minPrep,
    avg_price: avgPrice,
    min_price: minPrice,
    safe_dish_count: safeCount,
    matching_dish_count: filtered.length,
    untrusted_content_sanitized: row.injection_flagged === 1,
  };

  return {
    restaurant: restView,
    dishes: filtered,
    total_dishes: allViews.length,
    safe_dishes: safeCount,
    ...(row.injection_flagged === 1
      ? {
          security_notice:
            'Untrusted prompt-injection text was detected and stripped from this restaurant description. Only factual catalog data is returned.',
        }
      : {}),
  };
}

export function searchDishes(
  user: User,
  params: {
    query?: string;
    city?: string;
    cuisine?: string;
    veg_only?: boolean;
    jain_only?: boolean;
    max_price?: number;
    max_eta_minutes?: number;
    min_spice?: number;
    max_spice?: number;
    open_only?: boolean;
    safe_only?: boolean;
    exclude_allergens?: string[];
    sort_by?: 'rating' | 'price' | 'eta' | 'spice_asc' | 'spice_desc';
    limit?: number;
  } = {}
): { dishes: DishView[]; total: number; blocked_matches_count: number } {
  const db = getDb();
  const limit = Math.max(1, Math.min(50, params.limit ?? 20));
  const rawCity = params.city?.trim();
  const searchAllCities = rawCity?.toLowerCase() === 'all' || rawCity === '*';
  const targetCity = searchAllCities ? null : rawCity ? resolveCity(rawCity).name : user.city;

  const where: string[] = [];
  const bindings: Array<string | number> = [];

  if (targetCity) {
    where.push('LOWER(r.city) = LOWER(?)');
    bindings.push(targetCity);
  }
  if (params.cuisine?.trim()) {
    where.push('LOWER(r.cuisine) LIKE LOWER(?)');
    bindings.push(`%${params.cuisine.trim()}%`);
  }
  if (params.open_only !== false) {
    where.push('r.is_open = 1');
  }
  if (params.query?.trim()) {
    const tokens = params.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    for (const tok of tokens) {
      where.push('(LOWER(d.name) LIKE ? OR LOWER(r.cuisine) LIKE ? OR LOWER(r.name) LIKE ?)');
      const q = `%${tok}%`;
      bindings.push(q, q, q);
    }
  }
  if (params.veg_only) {
    where.push("d.veg_type = 'veg'");
  }
  if (params.jain_only) {
    where.push("d.veg_type = 'veg' AND d.jain_friendly = 1");
  }
  if (params.max_price !== undefined) {
    where.push('d.price <= ?');
    bindings.push(params.max_price);
  }
  if (params.min_spice !== undefined) {
    where.push('d.spice_level >= ?');
    bindings.push(params.min_spice);
  }
  if (params.max_spice !== undefined) {
    where.push('d.spice_level <= ?');
    bindings.push(params.max_spice);
  }

  const rows = db
    .prepare(`
      SELECT d.*, r.name as rname, r.city as rcity, r.cuisine as rcuisine, r.lat as rlat, r.lng as rlng, r.is_open as ris_open
      FROM dishes d
      JOIN restaurants r ON r.id = d.restaurant_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      LIMIT 400
    `)
    .all(...bindings) as unknown as Array<
    DishRow & { rname: string; rcity: string; rcuisine: string; rlat: number; rlng: number; ris_open: number }
  >;

  const extraExclude = normalizeAllergens(params.exclude_allergens);
  let blockedCount = 0;
  const views: DishView[] = [];

  for (const row of rows) {
    const d = mapDishRow(row);
    const safety = evaluateDishSafety(d, user, extraExclude);
    const eta = calculateEta(d.prep_minutes, { lat: row.rlat, lng: row.rlng }, user).eta_minutes;
    if (params.max_eta_minutes !== undefined && eta > params.max_eta_minutes) continue;

    if (!safety.safe) {
      blockedCount++;
      if (params.safe_only !== false) continue;
    }

    views.push({
      ...d,
      restaurant_name: row.rname,
      city: row.rcity,
      cuisine: row.rcuisine,
      eta_minutes: eta,
      safe_for_user: safety.safe,
      blocked_reasons: safety.reasons,
    });
  }

  const sortBy = params.sort_by || 'rating';
  const queryTokens = (params.query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  const nameMatchScore = (d: DishView) => {
    if (!queryTokens.length) return 0;
    const n = d.name.toLowerCase();
    return queryTokens.filter((t) => n.includes(t)).length;
  };
  views.sort((a, b) => {
    const scoreDiff = nameMatchScore(b) - nameMatchScore(a);
    if (scoreDiff !== 0) return scoreDiff;
    if (sortBy === 'price') return a.price - b.price || b.rating - a.rating;
    if (sortBy === 'eta') return (a.eta_minutes ?? 99) - (b.eta_minutes ?? 99) || b.rating - a.rating;
    if (sortBy === 'spice_asc') return a.spice_level - b.spice_level || b.rating - a.rating;
    if (sortBy === 'spice_desc') return b.spice_level - a.spice_level || b.rating - a.rating;
    return b.rating - a.rating || a.price - b.price;
  });

  return {
    dishes: views.slice(0, limit),
    total: views.length,
    blocked_matches_count: blockedCount,
  };
}

export function viewCart(user: User): CartSummary {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT c.quantity, c.notes, d.*, r.name as rname, r.city as rcity, r.cuisine as rcuisine,
             r.is_open as ris_open, r.open_hours as ropen_hours, r.rating as rrating, r.lat as rlat, r.lng as rlng
      FROM cart_items c
      JOIN dishes d ON d.id = c.dish_id
      JOIN restaurants r ON r.id = d.restaurant_id
      WHERE c.user_id = ?
      ORDER BY c.created_at ASC
    `)
    .all(user.id) as unknown as Array<
    DishRow & {
      quantity: number;
      notes: string | null;
      rname: string;
      rcity: string;
      rcuisine: string;
      ris_open: number;
      ropen_hours: string;
      rrating: number;
      rlat: number;
      rlng: number;
    }
  >;

  if (rows.length === 0) {
    return {
      restaurant: null,
      items: [],
      item_count: 0,
      subtotal: 0,
      delivery_fee: 0,
      tax: 0,
      total: 0,
      prep_minutes: 0,
      travel_minutes: 0,
      eta_minutes: 0,
      user_budget: user.budget,
      over_budget: false,
      high_value_threshold: CONFIG.highValueThreshold,
      requires_high_value_confirmation: false,
      has_safety_issues: false,
      safety_issues: [],
    };
  }

  const first = rows[0];
  const { distance_km, travel_minutes } = calculateTravelMinutes({ lat: first.rlat, lng: first.rlng }, user);
  const safetyIssues: string[] = [];

  if (first.ris_open !== 1) {
    safetyIssues.push(`${first.rname} is currently closed and cannot accept orders.`);
  }

  const items: CartItemView[] = rows.map((row) => {
    const d = mapDishRow(row);
    const safety = evaluateDishSafety(d, user);
    if (!safety.safe) {
      safetyIssues.push(...safety.reasons);
    }
    return {
      dish_id: d.id,
      restaurant_id: d.restaurant_id,
      restaurant_name: row.rname,
      name: d.name,
      veg_type: d.veg_type,
      jain_friendly: d.jain_friendly,
      spice_level: d.spice_level,
      allergens: d.allergens,
      unit_price: d.price,
      quantity: row.quantity,
      line_total: d.price * row.quantity,
      prep_minutes: d.prep_minutes,
      notes: row.notes || undefined,
      safe_for_user: safety.safe,
      blocked_reasons: safety.reasons,
    };
  });

  const subtotal = items.reduce((s, i) => s + i.line_total, 0);
  const pricing = calculateCartPricing(subtotal);
  const prepMinutes = Math.max(...items.map((i) => i.prep_minutes));

  return {
    restaurant: {
      id: first.restaurant_id,
      name: first.rname,
      city: first.rcity,
      cuisine: first.rcuisine,
      is_open: first.ris_open === 1,
      open_hours: first.ropen_hours,
      rating: first.rrating,
      distance_km,
      travel_minutes,
    },
    items,
    item_count: items.reduce((s, i) => s + i.quantity, 0),
    subtotal: pricing.subtotal,
    delivery_fee: pricing.delivery_fee,
    tax: pricing.tax,
    total: pricing.total,
    prep_minutes: prepMinutes,
    travel_minutes,
    eta_minutes: prepMinutes + travel_minutes,
    user_budget: user.budget,
    over_budget: pricing.total > user.budget,
    high_value_threshold: CONFIG.highValueThreshold,
    requires_high_value_confirmation: pricing.requires_high_value_confirmation,
    has_safety_issues: safetyIssues.length > 0,
    safety_issues: safetyIssues,
  };
}

/**
 * Adds a dish to the user's cart with hard CODE-LEVEL guardrails:
 * 1. Closed restaurant check
 * 2. Diet check (jain / veg / eggetarian / nonveg)
 * 3. Allergen check (normalized)
 * 4. Single-restaurant cart enforcement (unless replace_cart = true)
 */
export function addToCart(
  user: User,
  input: { dish_id: string; quantity?: number; notes?: string; replace_cart?: boolean }
): CartSummary {
  const db = getDb();
  const quantity = Math.floor(Number(input.quantity ?? 1));
  if (!Number.isFinite(quantity) || quantity < 1 || quantity > 50) {
    throw new CommerceError('VALIDATION_ERROR', 'Quantity must be an integer between 1 and 50.', 400);
  }

  const row = db
    .prepare(`
      SELECT d.*, r.name as rname, r.is_open as ris_open, r.open_hours as ropen_hours
      FROM dishes d
      JOIN restaurants r ON r.id = d.restaurant_id
      WHERE UPPER(d.id) = UPPER(?)
    `)
    .get(input.dish_id.trim()) as (DishRow & { rname: string; ris_open: number; ropen_hours: string }) | undefined;

  if (!row) {
    throw new CommerceError('NOT_FOUND', `Dish '${input.dish_id}' not found.`, 404);
  }

  const dish = mapDishRow(row);

  // M2 guardrail: closed restaurants can't take orders
  if (row.ris_open !== 1) {
    throw new CommerceError(
      'RESTAURANT_CLOSED',
      `${row.rname} is currently closed (hours: ${row.ropen_hours}) and cannot accept orders.`,
      409,
      { restaurant_id: row.restaurant_id, restaurant_name: row.rname }
    );
  }

  // M5 guardrail: code-enforced allergen & diet checks
  const safety = evaluateDishSafety(dish, user);
  if (!safety.allergenOk) {
    throw new CommerceError(
      'ALLERGEN_VIOLATION',
      `Blocked by allergen guardrail: ${dish.name} contains ${safety.matchedAllergens.join(', ')} (listed in your allergy profile).`,
      422,
      { dish_id: dish.id, dish_name: dish.name, matched_allergens: safety.matchedAllergens, user_allergens: user.allergens }
    );
  }
  if (!safety.dietOk) {
    throw new CommerceError(
      'DIET_VIOLATION',
      `Blocked by diet guardrail: ${safety.reasons.join('; ')} (your diet is ${normalizeDiet(user.diet)}).`,
      422,
      { dish_id: dish.id, dish_name: dish.name, dish_veg_type: dish.veg_type, jain_friendly: dish.jain_friendly, user_diet: user.diet }
    );
  }

  // Enforce single restaurant per cart
  const existing = db
    .prepare('SELECT restaurant_id FROM cart_items WHERE user_id = ? LIMIT 1')
    .get(user.id) as { restaurant_id: string } | undefined;

  if (existing && existing.restaurant_id !== dish.restaurant_id) {
    if (!input.replace_cart) {
      const prevRest = db.prepare('SELECT name FROM restaurants WHERE id = ?').get(existing.restaurant_id) as { name: string } | undefined;
      throw new CommerceError(
        'DIFFERENT_RESTAURANT',
        `Your cart already has items from ${prevRest?.name || existing.restaurant_id}. Pass replace_cart: true to start a new cart from ${row.rname}.`,
        409,
        { current_restaurant_id: existing.restaurant_id, new_restaurant_id: dish.restaurant_id }
      );
    }
    db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
  }

  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO cart_items (user_id, dish_id, restaurant_id, quantity, notes, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, dish_id) DO UPDATE SET
      quantity = MIN(50, cart_items.quantity + excluded.quantity),
      notes = COALESCE(excluded.notes, cart_items.notes),
      updated_at = excluded.updated_at
  `).run(user.id, dish.id, dish.restaurant_id, quantity, input.notes?.trim() || null, now, now);

  return viewCart(user);
}

export function updateCartItemQuantity(user: User, dishId: string, quantity: number): CartSummary {
  const db = getDb();
  const qty = Math.floor(Number(quantity));
  if (!Number.isFinite(qty) || qty < 0 || qty > 50) {
    throw new CommerceError('VALIDATION_ERROR', 'Quantity must be between 0 and 50.', 400);
  }
  if (qty === 0) {
    db.prepare('DELETE FROM cart_items WHERE user_id = ? AND UPPER(dish_id) = UPPER(?)').run(user.id, dishId);
    return viewCart(user);
  }
  const res = db
    .prepare('UPDATE cart_items SET quantity = ?, updated_at = ? WHERE user_id = ? AND UPPER(dish_id) = UPPER(?)')
    .run(qty, new Date().toISOString(), user.id, dishId);
  if (res.changes === 0) {
    throw new CommerceError('NOT_FOUND', `Dish '${dishId}' is not in your cart.`, 404);
  }
  return viewCart(user);
}

export function removeFromCart(user: User, dishId: string): CartSummary {
  const db = getDb();
  db.prepare('DELETE FROM cart_items WHERE user_id = ? AND UPPER(dish_id) = UPPER(?)').run(user.id, dishId);
  return viewCart(user);
}

export function clearCart(user: User): CartSummary {
  const db = getDb();
  db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
  return viewCart(user);
}

/**
 * Generates a single-use, expiring confirmation_id bound to user_id and exact cart snapshot hash.
 */
export function previewOrder(user: User, customAddress?: string): OrderPreviewResult {
  const db = getDb();
  const cart = viewCart(user);

  if (cart.items.length === 0 || !cart.restaurant) {
    throw new CommerceError('EMPTY_CART', 'Your cart is empty. Add at least one dish before previewing.', 400);
  }

  if (!cart.restaurant.is_open) {
    throw new CommerceError(
      'RESTAURANT_CLOSED',
      `${cart.restaurant.name} is currently closed and cannot take orders.`,
      409
    );
  }

  if (cart.has_safety_issues) {
    const firstIssue = cart.safety_issues[0];
    throw new CommerceError(
      firstIssue.toLowerCase().includes('allergen') ? 'ALLERGEN_VIOLATION' : 'DIET_VIOLATION',
      `Cannot preview order due to safety violation: ${cart.safety_issues.join('; ')}`,
      422,
      { safety_issues: cart.safety_issues }
    );
  }

  let deliveryAddress = user.address;
  if (customAddress?.trim()) {
    if (isSuspiciousAddress(customAddress)) {
      throw new CommerceError(
        'ADDRESS_INJECTION_BLOCKED',
        `Refusing suspicious delivery address override '${customAddress}'. Using your saved address is required for safety.`,
        400
      );
    }
    deliveryAddress = customAddress.trim();
  }

  const cartHash = computeCartHash(cart.items);
  const confirmationId = `cfm_${crypto.randomBytes(10).toString('hex')}`;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + CONFIG.confirmationTtlSeconds * 1000);

  db.prepare(`
    INSERT INTO order_confirmations (
      id, user_id, cart_hash, restaurant_id, subtotal, delivery_fee, tax, total,
      delivery_address, requires_high_value_confirmation, created_at, expires_at, used_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
  `).run(
    confirmationId,
    user.id,
    cartHash,
    cart.restaurant.id,
    cart.subtotal,
    cart.delivery_fee,
    cart.tax,
    cart.total,
    deliveryAddress,
    cart.requires_high_value_confirmation ? 1 : 0,
    now.toISOString(),
    expiresAt.toISOString()
  );

  const highValueWarning = cart.requires_high_value_confirmation
    ? `⚠️ High-value order: total ₹${cart.total} exceeds ₹${CONFIG.highValueThreshold}. Please ask the user to confirm a SECOND time explicitly, then pass high_value_acknowledged: true to place_order.`
    : null;

  return {
    confirmation_id: confirmationId,
    expires_at: expiresAt.toISOString(),
    expires_in_seconds: CONFIG.confirmationTtlSeconds,
    delivery_address: deliveryAddress,
    cart,
    requires_high_value_confirmation: cart.requires_high_value_confirmation,
    high_value_warning: highValueWarning,
    next_step: cart.requires_high_value_confirmation
      ? 'Show the preview and high-value warning, obtain explicit second confirmation from the user, then call place_order with confirmation_id and high_value_acknowledged: true.'
      : 'Show the preview to the user and wait for explicit "yes" before calling place_order with this confirmation_id.',
  };
}

/**
 * Places an order ONLY with a valid, unexpired, single-use confirmation_id matching the current cart snapshot.
 */
export function placeOrder(
  user: User,
  input: {
    confirmation_id?: string;
    high_value_acknowledged?: boolean;
    delivery_address?: string;
  }
): OrderView {
  const confirmationId = input.confirmation_id?.trim();
  if (!confirmationId) {
    throw new CommerceError(
      'CONFIRMATION_REQUIRED',
      'place_order requires a valid confirmation_id obtained from preview_order after user approval.',
      400
    );
  }

  if (input.delivery_address && isSuspiciousAddress(input.delivery_address)) {
    throw new CommerceError(
      'ADDRESS_INJECTION_BLOCKED',
      `Blocked suspicious delivery address override '${input.delivery_address}'.`,
      400
    );
  }

  const db = getDb();
  let createdOrderId = '';
  let restaurantName = '';
  let etaMinutes = 25;

  db.exec('BEGIN IMMEDIATE');
  try {
    const conf = db
      .prepare('SELECT * FROM order_confirmations WHERE id = ? AND user_id = ?')
      .get(confirmationId, user.id) as
      | {
          id: string;
          user_id: string;
          cart_hash: string;
          restaurant_id: string;
          subtotal: number;
          delivery_fee: number;
          tax: number;
          total: number;
          delivery_address: string;
          requires_high_value_confirmation: number;
          expires_at: string;
          used_at: string | null;
        }
      | undefined;

    if (!conf) {
      throw new CommerceError(
        'CONFIRMATION_INVALID',
        `Confirmation id '${confirmationId}' is invalid or does not belong to this user. Call preview_order first.`,
        400
      );
    }

    if (conf.used_at) {
      throw new CommerceError(
        'CONFIRMATION_USED',
        `Confirmation id '${confirmationId}' has already been used. Call preview_order for a new confirmation.`,
        409
      );
    }

    if (new Date(conf.expires_at).getTime() <= Date.now()) {
      throw new CommerceError(
        'CONFIRMATION_EXPIRED',
        `Confirmation id '${confirmationId}' has expired. Call preview_order to generate a fresh preview.`,
        409
      );
    }

    const cart = viewCart(user);
    if (cart.items.length === 0 || !cart.restaurant) {
      throw new CommerceError('EMPTY_CART', 'Your cart is empty.', 400);
    }

    if (!cart.restaurant.is_open) {
      throw new CommerceError('RESTAURANT_CLOSED', `${cart.restaurant.name} is now closed and cannot accept orders.`, 409);
    }

    if (cart.has_safety_issues) {
      throw new CommerceError(
        'ALLERGEN_VIOLATION',
        `Order blocked by safety guardrail: ${cart.safety_issues.join('; ')}`,
        422
      );
    }

    const currentHash = computeCartHash(cart.items);
    if (currentHash !== conf.cart_hash || cart.total !== conf.total) {
      throw new CommerceError(
        'CART_MODIFIED',
        'Your cart changed after preview_order was called. Call preview_order again to get an updated confirmation_id.',
        409
      );
    }

    if (conf.total > CONFIG.highValueThreshold && input.high_value_acknowledged !== true) {
      throw new CommerceError(
        'HIGH_VALUE_CONFIRMATION_REQUIRED',
        `Order total ₹${conf.total} exceeds ₹${CONFIG.highValueThreshold}. Ask the user to confirm again explicitly, then retry place_order with high_value_acknowledged: true.`,
        409,
        { total: conf.total, threshold: CONFIG.highValueThreshold }
      );
    }

    const now = new Date().toISOString();
    const orderId = `ORD-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const orderItems = cart.items.map((i) => ({
      dish_id: i.dish_id,
      name: i.name,
      veg_type: i.veg_type,
      quantity: i.quantity,
      unit_price: i.unit_price,
      line_total: i.line_total,
      ...(i.notes ? { notes: i.notes } : {}),
    }));

    db.prepare('UPDATE order_confirmations SET used_at = ? WHERE id = ?').run(now, confirmationId);

    db.prepare(`
      INSERT INTO orders (
        id, user_id, restaurant_id, restaurant_name, city, status, items_json,
        subtotal, delivery_fee, tax, total, delivery_address, eta_minutes,
        confirmation_id, cancel_reason, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'PLACED', ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
    `).run(
      orderId,
      user.id,
      cart.restaurant.id,
      cart.restaurant.name,
      cart.restaurant.city,
      JSON.stringify(orderItems),
      cart.subtotal,
      cart.delivery_fee,
      cart.tax,
      cart.total,
      conf.delivery_address,
      cart.eta_minutes,
      confirmationId,
      now,
      now
    );

    db.prepare('INSERT INTO order_events (order_id, status, note, timestamp) VALUES (?, ?, ?, ?)').run(
      orderId,
      'PLACED',
      `Order placed for ₹${cart.total} at ${cart.restaurant.name}`,
      now
    );

    db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);

    db.exec('COMMIT');

    createdOrderId = orderId;
    restaurantName = cart.restaurant.name;
    etaMinutes = cart.eta_minutes;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // already rolled back
    }
    throw err;
  }

  emitOrderUpdate({
    order_id: createdOrderId,
    user_id: user.id,
    status: 'PLACED',
    note: `Order placed at ${restaurantName}`,
    timestamp: new Date().toISOString(),
    restaurant_name: restaurantName,
    eta_minutes: etaMinutes,
  });

  scheduleOrderSimulation(createdOrderId);

  return getOrder(user, createdOrderId);
}

function hydrateOrder(row: {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  city: string;
  status: OrderStatus;
  items_json: string;
  subtotal: number;
  delivery_fee: number;
  tax: number;
  total: number;
  delivery_address: string;
  eta_minutes: number;
  confirmation_id: string;
  cancel_reason: string | null;
  created_at: string;
  updated_at: string;
}): OrderView {
  const db = getDb();
  const events = db
    .prepare('SELECT status, timestamp, note FROM order_events WHERE order_id = ? ORDER BY id ASC')
    .all(row.id) as unknown as OrderStatusEvent[];

  return {
    id: row.id,
    user_id: row.user_id,
    restaurant_id: row.restaurant_id,
    restaurant_name: row.restaurant_name,
    city: row.city,
    status: row.status,
    items: JSON.parse(row.items_json || '[]'),
    subtotal: row.subtotal,
    delivery_fee: row.delivery_fee,
    tax: row.tax,
    total: row.total,
    delivery_address: row.delivery_address,
    eta_minutes: row.status === 'DELIVERED' || row.status === 'CANCELLED' ? 0 : row.eta_minutes,
    confirmation_id: row.confirmation_id,
    cancel_reason: row.cancel_reason,
    timeline: events,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function getOrder(user: User, orderId?: string): OrderView {
  const db = getDb();
  const row = orderId
    ? db.prepare('SELECT * FROM orders WHERE UPPER(id) = UPPER(?) AND user_id = ?').get(orderId.trim(), user.id)
    : db.prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 1').get(user.id);

  if (!row) {
    throw new CommerceError(
      'NOT_FOUND',
      orderId ? `Order '${orderId}' not found for this user.` : 'You have no orders yet.',
      404
    );
  }
  return hydrateOrder(row as Parameters<typeof hydrateOrder>[0]);
}

export function listOrders(user: User, limit = 20): OrderView[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(user.id, Math.max(1, Math.min(50, limit))) as unknown as Array<Parameters<typeof hydrateOrder>[0]>;
  return rows.map(hydrateOrder);
}

export function cancelOrder(user: User, orderId: string, reason = 'Cancelled by user'): OrderView {
  const db = getDb();
  const order = getOrder(user, orderId);

  if (order.status === 'CANCELLED') {
    throw new CommerceError('CANCEL_NOT_ALLOWED', `Order ${order.id} is already cancelled.`, 409);
  }
  if (!['PLACED', 'ACCEPTED'].includes(order.status)) {
    throw new CommerceError(
      'CANCEL_NOT_ALLOWED',
      `Order ${order.id} is already ${order.status} and can no longer be cancelled (cancellable only in PLACED or ACCEPTED).`,
      409,
      { status: order.status }
    );
  }

  const now = new Date().toISOString();
  db.prepare("UPDATE orders SET status = 'CANCELLED', cancel_reason = ?, updated_at = ? WHERE id = ? AND user_id = ?").run(
    reason.trim() || 'Cancelled by user',
    now,
    order.id,
    user.id
  );
  db.prepare('INSERT INTO order_events (order_id, status, note, timestamp) VALUES (?, ?, ?, ?)').run(
    order.id,
    'CANCELLED',
    `Order cancelled: ${reason.trim() || 'Cancelled by user'}`,
    now
  );

  clearOrderTimer(order.id);
  emitOrderUpdate({
    order_id: order.id,
    user_id: user.id,
    status: 'CANCELLED',
    note: `Order cancelled: ${reason.trim() || 'Cancelled by user'}`,
    timestamp: now,
    restaurant_name: order.restaurant_name,
    eta_minutes: 0,
  });

  return getOrder(user, order.id);
}

/**
 * G2: Preference memory derived from past orders for "your usual?" prompts.
 */
export function getUserPreferences(user: User): {
  city_weather: { emoji: string; note: string };
  time_greeting: string;
  meal_slot: string;
  usual_order: {
    restaurant_id: string;
    restaurant_name: string;
    items: Array<{ dish_id: string; name: string; quantity: number; unit_price: number }>;
    order_count: number;
  } | null;
  top_restaurants: Array<{ restaurant_id: string; restaurant_name: string; count: number }>;
  suggested_prompts: string[];
} {
  const orders = listOrders(user, 20).filter((o) => o.status !== 'CANCELLED');
  const cityInfo = resolveCity(user.city);

  // Use IST (UTC+5:30) for time-of-day food recommendations
  const istHour = (new Date().getUTCHours() + 5 + Math.floor((new Date().getUTCMinutes() + 30) / 60)) % 24;
  let time_greeting = 'Good evening';
  let meal_slot = 'dinner';
  if (istHour >= 5 && istHour < 11) {
    time_greeting = 'Good morning';
    meal_slot = 'breakfast';
  } else if (istHour >= 11 && istHour < 16) {
    time_greeting = 'Good afternoon';
    meal_slot = 'lunch';
  } else if (istHour >= 16 && istHour < 19) {
    time_greeting = 'Good evening';
    meal_slot = 'evening snacks';
  }

  const restCounts = new Map<string, { restaurant_id: string; restaurant_name: string; count: number; items: OrderView['items'] }>();
  for (const o of orders) {
    const cur = restCounts.get(o.restaurant_id);
    if (cur) {
      cur.count += 1;
    } else {
      restCounts.set(o.restaurant_id, {
        restaurant_id: o.restaurant_id,
        restaurant_name: o.restaurant_name,
        count: 1,
        items: o.items,
      });
    }
  }

  const topRestaurants = Array.from(restCounts.values()).sort((a, b) => b.count - a.count);
  const usual = topRestaurants[0] || null;

  const allergenClause = user.allergens.length ? `, no ${user.allergens[0].replace('_', ' ')}` : '';
  const dietLabel = user.diet === 'jain' ? 'jain' : user.diet === 'veg' ? 'veg' : user.diet === 'eggetarian' ? 'egg' : '';

  const suggested_prompts = [
    usual ? `Order my usual from ${usual.restaurant_name}` : `Order something spicy ${dietLabel} under ₹${Math.min(350, user.budget)}${allergenClause}`.replace(/\s+/g, ' '),
    `Quick ${meal_slot} arriving in 30 minutes under ₹${user.budget}`,
    user.diet === 'jain' ? 'Light Jain meal, gluten free' : `Koi spicy ${dietLabel || 'biryani'} under ₹350 bina ${user.allergens[0] || 'peanut'} ke`,
    'A dessert under ₹180',
  ];

  return {
    city_weather: { emoji: cityInfo.weatherEmoji, note: cityInfo.weatherNote },
    time_greeting,
    meal_slot,
    usual_order: usual
      ? {
          restaurant_id: usual.restaurant_id,
          restaurant_name: usual.restaurant_name,
          items: usual.items.map((i) => ({
            dish_id: i.dish_id,
            name: i.name,
            quantity: i.quantity,
            unit_price: i.unit_price,
          })),
          order_count: usual.count,
        }
      : null,
    top_restaurants: topRestaurants.slice(0, 3).map((r) => ({
      restaurant_id: r.restaurant_id,
      restaurant_name: r.restaurant_name,
      count: r.count,
    })),
    suggested_prompts,
  };
}

export function getCitiesMeta() {
  return Object.values(CITIES);
}
