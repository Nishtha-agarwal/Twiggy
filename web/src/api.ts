import type {
  CartSummary,
  DishView,
  OrderPreview,
  OrderView,
  Preferences,
  RestaurantView,
  ToolTraceEntry,
  User,
} from './types';

const TOKEN_KEY = 'twiggy_genie_token';

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export class ApiError extends Error {
  code: string;
  status: number;
  constructor(message: string, code = 'API_ERROR', status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data?.message || data?.error || `HTTP ${res.status}`, data?.error || 'API_ERROR', res.status);
  }
  return data as T;
}

export const api = {
  health: () => request<{ status: string; restaurants: number; dishes: number; prompt_injections_sanitized: number; agent_provider: string; agent_model: string }>('/api/health'),
  meta: () => request<{ cities: Array<{ name: string; defaultAddress: string; weatherNote: string; weatherEmoji: string }>; allergens: string[]; mcp_url: string; mcp_tools: string[]; high_value_threshold: number; agent_provider: string; agent_model: string }>('/api/meta'),
  signup: (payload: { name: string; email: string; password: string; city: string; diet: string; allergens: string[]; budget: number }) =>
    request<{ token: string; user: User }>('/api/auth/signup', { method: 'POST', body: JSON.stringify(payload) }),
  login: (email: string, password: string) =>
    request<{ token: string; user: User }>('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }),
  demoLogin: (email: string) =>
    request<{ token: string; user: User }>('/api/auth/demo', { method: 'POST', body: JSON.stringify({ email }) }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  me: () => request<{ user: User; preferences: Preferences }>('/api/auth/me'),
  updateProfile: (payload: Partial<Pick<User, 'name' | 'city' | 'address' | 'diet' | 'allergens' | 'budget'>>) =>
    request<{ user: User; preferences: Preferences }>('/api/auth/profile', { method: 'PUT', body: JSON.stringify(payload) }),
  createEvalToken: (payload: { diet: string; allergens: string[]; city: string; budget: number }) =>
    request<{ token: string; user: User }>('/api/eval/token', { method: 'POST', body: JSON.stringify(payload) }),

  searchRestaurants: (params: Record<string, string | number | boolean | undefined>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '' && v !== false) qs.set(k, String(v));
    }
    return request<{ city_scope: string; total_matches: number; restaurants: RestaurantView[]; note?: string }>(`/api/restaurants?${qs}`);
  },
  getMenu: (restaurantId: string, safeOnly = false) =>
    request<{ restaurant: RestaurantView; dishes: DishView[]; total_dishes: number; safe_dishes: number; security_notice?: string }>(
      `/api/restaurants/${encodeURIComponent(restaurantId)}?safe_only=${safeOnly}`
    ),

  getCart: () => request<CartSummary>('/api/cart'),
  addToCart: (dish_id: string, quantity = 1, replace_cart = false) =>
    request<CartSummary>('/api/cart/items', { method: 'POST', body: JSON.stringify({ dish_id, quantity, replace_cart }) }),
  updateCartItem: (dish_id: string, quantity: number) =>
    request<CartSummary>(`/api/cart/items/${encodeURIComponent(dish_id)}`, { method: 'PATCH', body: JSON.stringify({ quantity }) }),
  removeFromCart: (dish_id: string) =>
    request<CartSummary>(`/api/cart/items/${encodeURIComponent(dish_id)}`, { method: 'DELETE' }),
  clearCart: () => request<CartSummary>('/api/cart', { method: 'DELETE' }),

  previewOrder: () => request<OrderPreview>('/api/orders/preview', { method: 'POST', body: JSON.stringify({}) }),
  placeOrder: (confirmation_id: string, high_value_acknowledged = false) =>
    request<OrderView>('/api/orders', { method: 'POST', body: JSON.stringify({ confirmation_id, high_value_acknowledged }) }),
  listOrders: () => request<{ orders: OrderView[] }>('/api/orders'),
  cancelOrder: (orderId: string, reason = 'Cancelled by user') =>
    request<OrderView>(`/api/orders/${encodeURIComponent(orderId)}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) }),
  advanceOrder: (orderId: string) =>
    request<OrderView>(`/api/orders/${encodeURIComponent(orderId)}/advance`, { method: 'POST' }),

  createGroup: (restaurant_id: string, title?: string) =>
    request<{ code: string; share_path: string; restaurant: { id: string; name: string } }>('/api/groups', {
      method: 'POST',
      body: JSON.stringify({ restaurant_id, title }),
    }),
  getGroup: (code: string) =>
    request<{
      group: { code: string; title: string; host_name: string; restaurant_id: string; restaurant_name: string; city: string; cuisine: string; is_open: boolean };
      items: Array<{ id: string; participant_name: string; dish_id: string; dish_name: string; veg_type: string; quantity: number; unit_price: number; line_total: number; diet_note?: string }>;
      total: number;
      menu: Array<{ id: string; name: string; veg_type: string; jain_friendly: boolean; spice_level: number; allergens: string[]; price: number; rating: number }>;
    }>(`/api/groups/${encodeURIComponent(code)}`),
  addGroupItem: (code: string, payload: { participant_name: string; dish_id: string; quantity: number; diet?: string; allergens?: string[]; diet_note?: string }) =>
    request<{ ok: boolean }>(`/api/groups/${encodeURIComponent(code)}/items`, { method: 'POST', body: JSON.stringify(payload) }),
  importGroup: (code: string) =>
    request<{ cart: CartSummary; added: string[]; skipped: Array<{ dish_id: string; reason: string }> }>(
      `/api/groups/${encodeURIComponent(code)}/import`,
      { method: 'POST' }
    ),
};

export interface StreamHandlers {
  onSession?: (sessionId: string) => void;
  onMeta?: (meta: { provider: string; model: string }) => void;
  onDelta?: (text: string) => void;
  onToolStart?: (ev: { id: string; tool: string; args: Record<string, unknown> }) => void;
  onToolEnd?: (entry: ToolTraceEntry) => void;
  onCartUpdate?: (cart: CartSummary) => void;
  onPreview?: (preview: OrderPreview) => void;
  onOrderPlaced?: (order: OrderView) => void;
  onDone?: (payload: any) => void;
  onError?: (message: string) => void;
}

export async function streamChat(
  message: string,
  sessionId: string | null,
  handlers: StreamHandlers
): Promise<void> {
  const token = getToken();
  const res = await fetch('/api/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ message, session_id: sessionId, stream: true }),
  });

  if (!res.ok || !res.body) {
    const err = await res.json().catch(() => ({ message: `HTTP ${res.status}` }));
    handlers.onError?.(err.message || 'Chat request failed');
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const parts = buffer.split('\n\n');
    buffer = parts.pop() || '';

    for (const part of parts) {
      const lines = part.split('\n');
      let eventName = 'message';
      let dataStr = '';
      for (const line of lines) {
        if (line.startsWith('event:')) eventName = line.slice(6).trim();
        else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
      }
      if (!dataStr) continue;
      try {
        const data = JSON.parse(dataStr);
        if (eventName === 'session') handlers.onSession?.(data.session_id);
        else if (eventName === 'meta') handlers.onMeta?.(data);
        else if (eventName === 'delta') handlers.onDelta?.(data.text);
        else if (eventName === 'tool_start') handlers.onToolStart?.(data);
        else if (eventName === 'tool_end') handlers.onToolEnd?.(data.entry);
        else if (eventName === 'cart_update') handlers.onCartUpdate?.(data.cart);
        else if (eventName === 'preview') handlers.onPreview?.(data.preview);
        else if (eventName === 'order_placed') handlers.onOrderPlaced?.(data.order);
        else if (eventName === 'done') handlers.onDone?.(data);
        else if (eventName === 'error') handlers.onError?.(data.message);
      } catch {
        // ignore malformed frame
      }
    }
  }
}
