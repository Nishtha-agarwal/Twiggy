import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load repo-root .env if present
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config();

export const CONFIG = {
  port: Number(process.env.PORT || 3001),
  publicUrl: (process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 3001}`).replace(/\/$/, ''),
  databasePath: process.env.DATABASE_PATH
    ? path.resolve(process.env.DATABASE_PATH)
    : path.resolve(__dirname, '../../twiggy.db'),
  datasetDir: process.env.DATASET_DIR
    ? path.resolve(process.env.DATASET_DIR)
    : path.resolve(__dirname, '../../data/twiggy_genie_v1'),
  webDistDir: path.resolve(__dirname, '../../web/dist'),
  corsOrigin: process.env.CORS_ORIGIN || '*',
  confirmationTtlSeconds: Number(process.env.CONFIRMATION_TTL_SECONDS || 300),
  highValueThreshold: Number(process.env.HIGH_VALUE_THRESHOLD || 2000),
  orderSimStepMs: Number(process.env.ORDER_SIM_STEP_MS || 8000),
  deliveryFeeFlat: 35,
  freeDeliveryAbove: 499,
  gstRate: 0.05,
  llmProvider: (process.env.LLM_PROVIDER || 'auto').toLowerCase(),
  llmModel: process.env.LLM_MODEL || '',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  openaiApiKey: process.env.OPENAI_API_KEY || '',
  groqApiKey: process.env.GROQ_API_KEY || '',
  openrouterApiKey: process.env.OPENROUTER_API_KEY || '',
};

export interface CityInfo {
  name: string;
  lat: number;
  lng: number;
  defaultAddress: string;
  weatherNote: string;
  weatherEmoji: string;
}

export const CITIES: Record<string, CityInfo> = {
  Bengaluru: {
    name: 'Bengaluru',
    lat: 12.9716,
    lng: 77.5946,
    defaultAddress: '12th Main, Indiranagar, Bengaluru 560038',
    weatherNote: 'Cool evening drizzle (21°C) — great for hot dosa or spicy biryani',
    weatherEmoji: '🌧️',
  },
  Mumbai: {
    name: 'Mumbai',
    lat: 19.076,
    lng: 72.8777,
    defaultAddress: 'Carter Road, Bandra West, Mumbai 400050',
    weatherNote: 'Breezy coastal evening (28°C) — perfect for chaat or coastal seafood',
    weatherEmoji: '🌊',
  },
  Delhi: {
    name: 'Delhi',
    lat: 28.6139,
    lng: 77.209,
    defaultAddress: 'Hauz Khas Enclave, New Delhi 110016',
    weatherNote: 'Crisp winter evening (16°C) — warm North Indian curry hits the spot',
    weatherEmoji: '🧥',
  },
  Hyderabad: {
    name: 'Hyderabad',
    lat: 17.385,
    lng: 78.4867,
    defaultAddress: 'Road No. 12, Banjara Hills, Hyderabad 500034',
    weatherNote: 'Pleasant clear sky (25°C) — classic Hyderabadi biryani weather',
    weatherEmoji: '🌤️',
  },
  Chennai: {
    name: 'Chennai',
    lat: 13.0827,
    lng: 80.2707,
    defaultAddress: '2nd Avenue, Anna Nagar, Chennai 600040',
    weatherNote: 'Warm humid evening (30°C) — light South Indian fare or cool dessert',
    weatherEmoji: '☀️',
  },
  Pune: {
    name: 'Pune',
    lat: 18.5204,
    lng: 73.8567,
    defaultAddress: 'Lane 7, Koregaon Park, Pune 411001',
    weatherNote: 'Mild pleasant breeze (23°C) — cozy street food or healthy bowl',
    weatherEmoji: '🍃',
  },
};

export function resolveCity(city?: string | null): CityInfo {
  if (!city) return CITIES.Bengaluru;
  const trimmed = city.trim().toLowerCase();
  const aliases: Record<string, string> = {
    bangalore: 'Bengaluru',
    bengaluru: 'Bengaluru',
    blr: 'Bengaluru',
    bombay: 'Mumbai',
    mumbai: 'Mumbai',
    bom: 'Mumbai',
    delhi: 'Delhi',
    'new delhi': 'Delhi',
    ncr: 'Delhi',
    hyderabad: 'Hyderabad',
    hyd: 'Hyderabad',
    chennai: 'Chennai',
    madras: 'Chennai',
    pune: 'Pune',
  };
  const key = aliases[trimmed] || Object.keys(CITIES).find((k) => k.toLowerCase() === trimmed);
  return key ? CITIES[key] : CITIES.Bengaluru;
}

export const ORDER_STATUS_FLOW = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
] as const;

export type OrderStatus = (typeof ORDER_STATUS_FLOW)[number] | 'CANCELLED';
export type DietType = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export type VegType = 'veg' | 'egg' | 'nonveg';
export const KNOWN_ALLERGENS = [
  'peanut',
  'tree_nut',
  'dairy',
  'egg',
  'gluten',
  'shellfish',
  'soy',
] as const;
