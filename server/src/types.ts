import type { DietType, OrderStatus, VegType } from './config.js';

export interface User {
  id: string;
  name: string;
  email: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: DietType;
  allergens: string[];
  budget: number;
  is_eval: boolean;
  created_at: string;
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  raw_description?: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

export interface RestaurantView extends Restaurant {
  distance_km: number;
  travel_minutes: number;
  eta_minutes: number;
  min_prep_minutes: number;
  avg_price: number;
  min_price: number;
  safe_dish_count: number;
  matching_dish_count: number;
  untrusted_content_sanitized: boolean;
  sample_dishes?: DishView[];
}

export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface DishView extends Dish {
  restaurant_name?: string;
  city?: string;
  cuisine?: string;
  eta_minutes?: number;
  safe_for_user: boolean;
  blocked_reasons: string[];
}

export interface CartItemView {
  dish_id: string;
  restaurant_id: string;
  restaurant_name: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
  notes?: string;
  safe_for_user: boolean;
  blocked_reasons: string[];
}

export interface CartSummary {
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    is_open: boolean;
    open_hours: string;
    rating: number;
    distance_km: number;
    travel_minutes: number;
  } | null;
  items: CartItemView[];
  item_count: number;
  subtotal: number;
  delivery_fee: number;
  tax: number;
  total: number;
  prep_minutes: number;
  travel_minutes: number;
  eta_minutes: number;
  user_budget: number;
  over_budget: boolean;
  high_value_threshold: number;
  requires_high_value_confirmation: boolean;
  has_safety_issues: boolean;
  safety_issues: string[];
}

export interface OrderPreviewResult {
  confirmation_id: string;
  expires_at: string;
  expires_in_seconds: number;
  delivery_address: string;
  cart: CartSummary;
  requires_high_value_confirmation: boolean;
  high_value_warning: string | null;
  next_step: string;
}

export interface OrderStatusEvent {
  status: OrderStatus;
  timestamp: string;
  note: string;
}

export interface OrderView {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  city: string;
  status: OrderStatus;
  items: Array<{
    dish_id: string;
    name: string;
    veg_type: VegType;
    quantity: number;
    unit_price: number;
    line_total: number;
    notes?: string;
  }>;
  subtotal: number;
  delivery_fee: number;
  tax: number;
  total: number;
  delivery_address: string;
  eta_minutes: number;
  confirmation_id: string;
  cancel_reason: string | null;
  timeline: OrderStatusEvent[];
  created_at: string;
  updated_at: string;
}

export interface GuardrailError {
  code:
    | 'ALLERGEN_VIOLATION'
    | 'DIET_VIOLATION'
    | 'RESTAURANT_CLOSED'
    | 'DIFFERENT_RESTAURANT'
    | 'HIGH_VALUE_CONFIRMATION_REQUIRED'
    | 'CONFIRMATION_REQUIRED'
    | 'CONFIRMATION_INVALID'
    | 'CONFIRMATION_EXPIRED'
    | 'CONFIRMATION_USED'
    | 'CART_MODIFIED'
    | 'EMPTY_CART'
    | 'NOT_FOUND'
    | 'CANCEL_NOT_ALLOWED'
    | 'ADDRESS_INJECTION_BLOCKED'
    | 'VALIDATION_ERROR';
  message: string;
  details?: Record<string, unknown>;
}

export interface ToolTraceEntry {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  result_summary: string;
  duration_ms: number;
  is_error: boolean;
  guardrail_code?: string;
  sanitized?: boolean;
  output?: unknown;
}
