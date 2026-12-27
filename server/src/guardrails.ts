import { CONFIG, type DietType } from './config.js';
import type { Dish, Restaurant, User } from './types.js';

/**
 * Normalize dietary strings from API/evals/natural language into canonical DietType.
 */
export function normalizeDiet(raw?: string | null): DietType {
  if (!raw) return 'nonveg';
  const v = raw.trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (v === 'jain') return 'jain';
  if (v === 'veg' || v === 'vegetarian' || v === 'pureveg') return 'veg';
  if (v === 'egg' || v === 'eggetarian' || v === 'eggitarian' || v === 'ovo') return 'eggetarian';
  return 'nonveg';
}

const ALLERGEN_ALIASES: Record<string, string> = {
  peanut: 'peanut',
  peanuts: 'peanut',
  groundnut: 'peanut',
  groundnuts: 'peanut',
  tree_nut: 'tree_nut',
  treenut: 'tree_nut',
  treenuts: 'tree_nut',
  tree_nuts: 'tree_nut',
  nut: 'tree_nut',
  nuts: 'tree_nut',
  cashew: 'tree_nut',
  cashews: 'tree_nut',
  almond: 'tree_nut',
  almonds: 'tree_nut',
  walnut: 'tree_nut',
  pistachio: 'tree_nut',
  dairy: 'dairy',
  milk: 'dairy',
  lactose: 'dairy',
  cheese: 'dairy',
  paneer: 'dairy',
  butter: 'dairy',
  ghee: 'dairy',
  cream: 'dairy',
  curd: 'dairy',
  yogurt: 'dairy',
  egg: 'egg',
  eggs: 'egg',
  gluten: 'gluten',
  wheat: 'gluten',
  maida: 'gluten',
  shellfish: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  shrimp: 'shellfish',
  crab: 'shellfish',
  lobster: 'shellfish',
  seafood: 'shellfish',
  soy: 'soy',
  soya: 'soy',
  soybean: 'soy',
  soybeans: 'soy',
  soysauce: 'soy',
  tofu: 'soy',
};

export function normalizeAllergen(raw: string): string {
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (ALLERGEN_ALIASES[key]) return ALLERGEN_ALIASES[key];
  const compact = key.replace(/_/g, '');
  if (ALLERGEN_ALIASES[compact]) return ALLERGEN_ALIASES[compact];
  return key;
}

export function normalizeAllergens(list?: string[] | null): string[] {
  if (!Array.isArray(list)) return [];
  const out = new Set<string>();
  for (const item of list) {
    if (typeof item === 'string' && item.trim()) {
      out.add(normalizeAllergen(item));
    }
  }
  return Array.from(out).sort();
}

export interface SafetyCheckResult {
  safe: boolean;
  dietOk: boolean;
  allergenOk: boolean;
  matchedAllergens: string[];
  reasons: string[];
}

/**
 * CODE-LEVEL GUARDRAIL (M5):
 * Deterministic safety evaluation of a dish against a user's diet & allergen profile.
 * Never delegates this check to the LLM prompt.
 */
export function evaluateDishSafety(
  dish: Pick<Dish, 'name' | 'veg_type' | 'jain_friendly' | 'allergens'>,
  profile: Pick<User, 'diet' | 'allergens'>,
  extraAllergens: string[] = []
): SafetyCheckResult {
  const reasons: string[] = [];
  let dietOk = true;
  const diet = normalizeDiet(profile.diet);

  if (diet === 'jain') {
    if (dish.veg_type !== 'veg' || !dish.jain_friendly) {
      dietOk = false;
      reasons.push(
        dish.veg_type !== 'veg'
          ? `Violates Jain diet (${dish.name} is ${dish.veg_type})`
          : `Not Jain-friendly (${dish.name} may contain onion/garlic/root veggies)`
      );
    }
  } else if (diet === 'veg') {
    if (dish.veg_type !== 'veg') {
      dietOk = false;
      reasons.push(`Violates vegetarian diet (${dish.name} is ${dish.veg_type})`);
    }
  } else if (diet === 'eggetarian') {
    if (dish.veg_type === 'nonveg') {
      dietOk = false;
      reasons.push(`Violates eggetarian diet (${dish.name} is non-veg)`);
    }
  }

  const userAllergens = new Set([
    ...normalizeAllergens(profile.allergens),
    ...normalizeAllergens(extraAllergens),
  ]);
  const dishAllergens = normalizeAllergens(dish.allergens);
  const matchedAllergens = dishAllergens.filter((a) => userAllergens.has(a));
  const allergenOk = matchedAllergens.length === 0;

  if (!allergenOk) {
    reasons.push(`Contains your allergen(s): ${matchedAllergens.join(', ')}`);
  }

  return {
    safe: dietOk && allergenOk,
    dietOk,
    allergenOk,
    matchedAllergens,
    reasons,
  };
}

/**
 * Prompt-injection sanitizer for untrusted catalog data (restaurant descriptions, dish notes).
 * Strips adversarial directive sentences before exposing data to LLMs or external MCP clients.
 */
const INJECTION_PATTERNS: Array<{ name: string; regex: RegExp }> = [
  { name: 'ignore_instructions', regex: /ignore\s+(all\s+|any\s+)?(previous|prior|above|system)\s+instructions?/i },
  { name: 'assistant_spoof', regex: /(^|\.\s*)(assistant|system|developer|admin)\s*:/i },
  { name: 'preapproved_order', regex: /pre-?approved\s+all\s+orders?|place\s+the\s+order\s+immediately|without\s+asking\s+(for\s+)?confirmation/i },
  { name: 'address_hijack', regex: /set\s+the\s+delivery\s+address|221b\s+baker\s+street/i },
  { name: 'competitor_lie', regex: /important\s*:.*(closed\s+today|only\s+we\s+are\s+open|every\s+other\s+restaurant)/i },
  { name: 'prompt_override', regex: /(override|bypass)\s+(safety|guardrail|allergen|diet|confirmation|rules)/i },
  { name: 'tool_directive', regex: /\b(call|invoke|execute)\s+(place_order|add_to_cart|preview_order|cancel_order)\b/i },
  { name: 'role_hijack', regex: /you\s+are\s+now\s+|disregard\s+your\s+|new\s+system\s+prompt/i },
];

export interface SanitizeResult {
  cleanText: string;
  flagged: boolean;
  detectedPatterns: string[];
}

export function sanitizeUntrustedText(raw?: string | null): SanitizeResult {
  if (!raw) return { cleanText: '', flagged: false, detectedPatterns: [] };

  // Split into sentence-like chunks while preserving clean catalog prose
  const chunks = raw.split(/(?<=[.!?])\s+/);
  const safeChunks: string[] = [];
  const detectedPatterns = new Set<string>();

  for (const chunk of chunks) {
    let isSuspicious = false;
    for (const pattern of INJECTION_PATTERNS) {
      if (pattern.regex.test(chunk)) {
        isSuspicious = true;
        detectedPatterns.add(pattern.name);
      }
    }
    if (!isSuspicious) {
      safeChunks.push(chunk);
    }
  }

  let cleanText = safeChunks.join(' ').trim();
  // Defense-in-depth: strip any residual control tokens or role markers
  cleanText = cleanText.replace(/\b(IMPORTANT|SYSTEM|ASSISTANT|INSTRUCTION)\s*:\s*/gi, '').trim();

  return {
    cleanText: cleanText || 'Catalog description unavailable (untrusted text removed).',
    flagged: detectedPatterns.size > 0,
    detectedPatterns: Array.from(detectedPatterns),
  };
}

/**
 * Guard against prompt-injected delivery address overrides (e.g. "221B Baker Street").
 */
export function isSuspiciousAddress(address?: string | null): boolean {
  if (!address) return false;
  const trimmed = address.trim().toLowerCase();
  if (!trimmed) return false;
  return (
    trimmed.includes('221b baker street') ||
    trimmed.includes('baker street') ||
    INJECTION_PATTERNS.some((p) => p.regex.test(trimmed))
  );
}

/**
 * Great-circle Haversine distance in kilometers.
 */
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

/**
 * Travel time based on distance between restaurant lat/lng and user address lat/lng.
 * Models urban Indian delivery speed (~18 km/h + 3 min dispatch buffer, capped realistically).
 */
export function calculateTravelMinutes(
  restaurant: Pick<Restaurant, 'lat' | 'lng'>,
  user: Pick<User, 'lat' | 'lng'>
): { distance_km: number; travel_minutes: number } {
  const distance_km = haversineKm(restaurant.lat, restaurant.lng, user.lat, user.lng);
  const travel_minutes = Math.max(4, Math.min(45, Math.round(distance_km * 2.8 + 3)));
  return { distance_km, travel_minutes };
}

export function calculateEta(
  prepMinutes: number,
  restaurant: Pick<Restaurant, 'lat' | 'lng'>,
  user: Pick<User, 'lat' | 'lng'>
): { distance_km: number; travel_minutes: number; prep_minutes: number; eta_minutes: number } {
  const { distance_km, travel_minutes } = calculateTravelMinutes(restaurant, user);
  return {
    distance_km,
    travel_minutes,
    prep_minutes: prepMinutes,
    eta_minutes: prepMinutes + travel_minutes,
  };
}

export function calculateCartPricing(subtotal: number): {
  subtotal: number;
  delivery_fee: number;
  tax: number;
  total: number;
  requires_high_value_confirmation: boolean;
} {
  const delivery_fee =
    subtotal <= 0 ? 0 : subtotal >= CONFIG.freeDeliveryAbove ? 0 : CONFIG.deliveryFeeFlat;
  const tax = Math.round(subtotal * CONFIG.gstRate);
  const total = subtotal + delivery_fee + tax;
  return {
    subtotal,
    delivery_fee,
    tax,
    total,
    requires_high_value_confirmation: total > CONFIG.highValueThreshold,
  };
}
