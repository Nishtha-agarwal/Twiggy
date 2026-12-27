export type DietType = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export type OrderStatus = 'PLACED' | 'ACCEPTED' | 'PREPARING' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED';

export interface User {
  id: string;
  name: string;
  email: string;
  city: string;
  address: string;
  diet: DietType;
  allergens: string[];
  budget: number;
  created_at: string;
}

export interface DishView {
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
  restaurant_name?: string;
  city?: string;
  cuisine?: string;
  eta_minutes?: number;
  safe_for_user: boolean;
  blocked_reasons: string[];
}

export interface RestaurantView {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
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

export interface CartItemView {
  dish_id: string;
  restaurant_id: string;
  restaurant_name: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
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

export interface OrderPreview {
  confirmation_id: string;
  expires_at: string;
  expires_in_seconds: number;
  delivery_address: string;
  cart: CartSummary;
  requires_high_value_confirmation: boolean;
  high_value_warning: string | null;
  next_step: string;
}

export interface OrderView {
  id: string;
  restaurant_id: string;
  restaurant_name: string;
  city: string;
  status: OrderStatus;
  items: Array<{
    dish_id: string;
    name: string;
    veg_type: 'veg' | 'egg' | 'nonveg';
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
  timeline: Array<{ status: OrderStatus; timestamp: string; note: string }>;
  created_at: string;
  updated_at: string;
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

export interface Preferences {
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
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'event';
  content: string;
  tool_trace?: ToolTraceEntry[];
  preview?: OrderPreview | null;
  order?: OrderView | null;
  provider?: string;
  model?: string;
  statusEvent?: {
    order_id: string;
    status: OrderStatus;
    note: string;
    restaurant_name: string;
    eta_minutes: number;
  };
}
