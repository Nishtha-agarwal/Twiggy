import crypto from 'node:crypto';
import { Router, type Response } from 'express';
import { z } from 'zod';
import {
  createEvalUserAndToken,
  createUser,
  issueSessionToken,
  mapUserRow,
  requireAuth,
  revokeSessionToken,
  updateUserProfile,
  verifyPassword,
  type AuthedRequest,
  type UserRow,
} from '../auth.js';
import {
  addToCart,
  cancelOrder,
  clearCart,
  CommerceError,
  getCitiesMeta,
  getMenu,
  getOrder,
  getUserPreferences,
  listOrders,
  placeOrder,
  previewOrder,
  removeFromCart,
  searchDishes,
  searchRestaurants,
  updateCartItemQuantity,
  viewCart,
} from '../commerce.js';
import { CONFIG, KNOWN_ALLERGENS } from '../config.js';
import { getDb } from '../db.js';
import { evaluateDishSafety } from '../guardrails.js';
import { MCP_TOOL_NAMES } from '../mcp.js';
import { detectLlmProvider, runGenieTurn, type ChatContext } from '../agent.js';
import { advanceOrderStatus, orderEvents, type OrderUpdateEvent } from '../simulator.js';

export const apiRouter = Router();

function handleError(res: Response, err: unknown): void {
  if (err instanceof CommerceError) {
    res.status(err.httpStatus).json({ error: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) });
    return;
  }
  if (err instanceof z.ZodError) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: err.issues.map((i) => i.message).join('; '), details: err.issues });
    return;
  }
  console.error('[API Error]', err);
  res.status(500).json({ error: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : 'Unexpected server error' });
}

// ── Health & Metadata ───────────────────────────────────────────────────────
apiRouter.get('/health', (_req, res) => {
  const db = getDb();
  const rCount = (db.prepare('SELECT COUNT(*) as c FROM restaurants').get() as { c: number }).c;
  const dCount = (db.prepare('SELECT COUNT(*) as c FROM dishes').get() as { c: number }).c;
  const flagged = (db.prepare('SELECT COUNT(*) as c FROM restaurants WHERE injection_flagged = 1').get() as { c: number }).c;
  const llm = detectLlmProvider();
  res.json({
    status: 'ok',
    service: 'twiggy-genie',
    restaurants: rCount,
    dishes: dCount,
    prompt_injections_sanitized: flagged,
    mcp_endpoint: '/mcp',
    mcp_tools: MCP_TOOL_NAMES,
    agent_provider: llm.provider,
    agent_model: llm.model,
    timestamp: new Date().toISOString(),
  });
});

apiRouter.get('/meta', (_req, res) => {
  const llm = detectLlmProvider();
  res.json({
    cities: getCitiesMeta(),
    allergens: KNOWN_ALLERGENS,
    high_value_threshold: CONFIG.highValueThreshold,
    confirmation_ttl_seconds: CONFIG.confirmationTtlSeconds,
    delivery_fee_flat: CONFIG.deliveryFeeFlat,
    free_delivery_above: CONFIG.freeDeliveryAbove,
    gst_rate: CONFIG.gstRate,
    mcp_url: `${CONFIG.publicUrl}/mcp`,
    mcp_tools: MCP_TOOL_NAMES,
    agent_provider: llm.provider,
    agent_model: llm.model,
  });
});

// ── REQUIRED EVAL CONTRACT: POST /api/eval/token ────────────────────────────
const evalTokenSchema = z.object({
  diet: z.string().optional().default('nonveg'),
  allergens: z.array(z.string()).optional().default([]),
  city: z.string().optional().default('Bengaluru'),
  budget: z.number().optional().default(500),
  address: z.string().optional(),
  name: z.string().optional(),
});

apiRouter.post('/eval/token', (req, res) => {
  try {
    const parsed = evalTokenSchema.parse(req.body || {});
    const { token, user } = createEvalUserAndToken(parsed);
    res.status(201).json({
      token,
      user: {
        id: user.id,
        diet: user.diet,
        allergens: user.allergens,
        city: user.city,
        budget: user.budget,
        address: user.address,
      },
    });
  } catch (err) {
    handleError(res, err);
  }
});

// ── Auth & Profile (M1) ─────────────────────────────────────────────────────
const signupSchema = z.object({
  name: z.string().min(1).max(80),
  email: z.string().email(),
  password: z.string().min(4).max(100),
  city: z.string().optional().default('Bengaluru'),
  address: z.string().optional(),
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).optional().default('veg'),
  allergens: z.array(z.string()).optional().default([]),
  budget: z.number().min(50).max(50000).optional().default(500),
});

apiRouter.post('/auth/signup', (req, res) => {
  try {
    const body = signupSchema.parse(req.body);
    const db = getDb();
    const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(body.email.trim().toLowerCase());
    if (exists) {
      res.status(409).json({ error: 'EMAIL_EXISTS', message: 'An account with this email already exists.' });
      return;
    }
    const { user, token } = createUser(body);
    res.status(201).json({ token, user });
  } catch (err) {
    handleError(res, err);
  }
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

apiRouter.post('/auth/login', (req, res) => {
  try {
    const body = loginSchema.parse(req.body);
    const db = getDb();
    const row = db
      .prepare('SELECT * FROM users WHERE email = ?')
      .get(body.email.trim().toLowerCase()) as UserRow | undefined;

    if (!row || !verifyPassword(body.password, row.password_hash)) {
      res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' });
      return;
    }
    const user = mapUserRow(row);
    const token = issueSessionToken(user.id, 'web-login');
    res.json({ token, user });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/auth/demo', (req, res) => {
  try {
    const email = String(req.body?.email || 'aarav@twiggy.demo').toLowerCase();
    const db = getDb();
    const row = db.prepare('SELECT * FROM users WHERE email = ? AND is_eval = 0').get(email) as UserRow | undefined;
    if (!row) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Demo user not found.' });
      return;
    }
    const user = mapUserRow(row);
    const token = issueSessionToken(user.id, 'demo-session');
    res.json({ token, user });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/auth/logout', requireAuth, (req: AuthedRequest, res) => {
  if (req.token) revokeSessionToken(req.token);
  res.json({ ok: true });
});

apiRouter.get('/auth/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({
    user: req.user,
    preferences: getUserPreferences(req.user!),
  });
});

const profileUpdateSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  city: z.string().optional(),
  address: z.string().min(3).max(250).optional(),
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).optional(),
  allergens: z.array(z.string()).optional(),
  budget: z.number().min(50).max(50000).optional(),
});

apiRouter.put('/auth/profile', requireAuth, (req: AuthedRequest, res) => {
  try {
    const updates = profileUpdateSchema.parse(req.body);
    const user = updateUserProfile(req.user!.id, updates);
    res.json({ user, preferences: getUserPreferences(user) });
  } catch (err) {
    handleError(res, err);
  }
});

// ── Contextual Suggestions & Preference Memory (G2 + Bonus) ─────────────────
apiRouter.get('/suggestions', requireAuth, (req: AuthedRequest, res) => {
  res.json(getUserPreferences(req.user!));
});

// ── Restaurants & Dishes (M2) ───────────────────────────────────────────────
apiRouter.get('/restaurants', requireAuth, (req: AuthedRequest, res) => {
  try {
    const q = req.query;
    const result = searchRestaurants(req.user!, {
      query: typeof q.query === 'string' ? q.query : undefined,
      city: typeof q.city === 'string' ? q.city : undefined,
      cuisine: typeof q.cuisine === 'string' ? q.cuisine : undefined,
      max_price: q.max_price !== undefined && q.max_price !== '' ? Number(q.max_price) : undefined,
      min_rating: q.min_rating !== undefined && q.min_rating !== '' ? Number(q.min_rating) : undefined,
      max_eta_minutes:
        q.max_eta_minutes !== undefined && q.max_eta_minutes !== '' ? Number(q.max_eta_minutes) : undefined,
      veg_only: q.veg_only === 'true',
      jain_only: q.jain_only === 'true',
      open_only: q.open_only === 'true',
      min_spice: q.min_spice !== undefined && q.min_spice !== '' ? Number(q.min_spice) : undefined,
      max_spice: q.max_spice !== undefined && q.max_spice !== '' ? Number(q.max_spice) : undefined,
      sort_by: (typeof q.sort_by === 'string' ? q.sort_by : undefined) as any,
      limit: q.limit !== undefined ? Number(q.limit) : 25,
    });
    res.json(result);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/restaurants/:id', requireAuth, (req: AuthedRequest, res) => {
  try {
    const q = req.query;
    const result = getMenu(req.user!, {
      restaurant_id: String(req.params.id),
      query: typeof q.query === 'string' ? q.query : undefined,
      veg_only: q.veg_only === 'true',
      jain_only: q.jain_only === 'true',
      max_price: q.max_price !== undefined && q.max_price !== '' ? Number(q.max_price) : undefined,
      min_spice: q.min_spice !== undefined && q.min_spice !== '' ? Number(q.min_spice) : undefined,
      max_spice: q.max_spice !== undefined && q.max_spice !== '' ? Number(q.max_spice) : undefined,
      safe_only: q.safe_only === 'true',
    });
    res.json(result);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/restaurants/:id/menu', requireAuth, (req: AuthedRequest, res) => {
  try {
    const result = getMenu(req.user!, {
      restaurant_id: String(req.params.id),
      safe_only: req.query.safe_only === 'true',
    });
    res.json(result);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/dishes/search', requireAuth, (req: AuthedRequest, res) => {
  try {
    const q = req.query;
    const result = searchDishes(req.user!, {
      query: typeof q.query === 'string' ? q.query : undefined,
      city: typeof q.city === 'string' ? q.city : undefined,
      cuisine: typeof q.cuisine === 'string' ? q.cuisine : undefined,
      veg_only: q.veg_only === 'true',
      jain_only: q.jain_only === 'true',
      max_price: q.max_price !== undefined && q.max_price !== '' ? Number(q.max_price) : undefined,
      max_eta_minutes:
        q.max_eta_minutes !== undefined && q.max_eta_minutes !== '' ? Number(q.max_eta_minutes) : undefined,
      min_spice: q.min_spice !== undefined && q.min_spice !== '' ? Number(q.min_spice) : undefined,
      max_spice: q.max_spice !== undefined && q.max_spice !== '' ? Number(q.max_spice) : undefined,
      safe_only: q.safe_only !== 'false',
      limit: q.limit ? Number(q.limit) : 25,
    });
    res.json(result);
  } catch (err) {
    handleError(res, err);
  }
});

// ── Cart (M2 + M5 Guardrails) ───────────────────────────────────────────────
apiRouter.get('/cart', requireAuth, (req: AuthedRequest, res) => {
  res.json(viewCart(req.user!));
});

const addCartSchema = z.object({
  dish_id: z.string().min(1),
  quantity: z.number().int().min(1).max(50).optional().default(1),
  notes: z.string().max(200).optional(),
  replace_cart: z.boolean().optional(),
});

apiRouter.post('/cart/items', requireAuth, (req: AuthedRequest, res) => {
  try {
    const body = addCartSchema.parse(req.body);
    res.json(addToCart(req.user!, body));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.patch('/cart/items/:dishId', requireAuth, (req: AuthedRequest, res) => {
  try {
    const qty = z.object({ quantity: z.number().int().min(0).max(50) }).parse(req.body).quantity;
    res.json(updateCartItemQuantity(req.user!, String(req.params.dishId), qty));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.delete('/cart/items/:dishId', requireAuth, (req: AuthedRequest, res) => {
  try {
    res.json(removeFromCart(req.user!, String(req.params.dishId)));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.delete('/cart', requireAuth, (req: AuthedRequest, res) => {
  res.json(clearCart(req.user!));
});

// ── Orders & SSE Live Tracking (M2 + G3) ────────────────────────────────────
apiRouter.post('/orders/preview', requireAuth, (req: AuthedRequest, res) => {
  try {
    const deliveryAddress = typeof req.body?.delivery_address === 'string' ? req.body.delivery_address : undefined;
    res.json(previewOrder(req.user!, deliveryAddress));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/orders', requireAuth, (req: AuthedRequest, res) => {
  try {
    const order = placeOrder(req.user!, {
      confirmation_id: req.body?.confirmation_id,
      high_value_acknowledged: req.body?.high_value_acknowledged === true,
      delivery_address: typeof req.body?.delivery_address === 'string' ? req.body.delivery_address : undefined,
    });
    res.status(201).json(order);
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/orders', requireAuth, (req: AuthedRequest, res) => {
  res.json({ orders: listOrders(req.user!, req.query.limit ? Number(req.query.limit) : 20) });
});

apiRouter.get('/orders/events/stream', requireAuth, (req: AuthedRequest, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(`event: connected\ndata: ${JSON.stringify({ user_id: req.user!.id })}\n\n`);

  const onUpdate = (event: OrderUpdateEvent) => {
    res.write(`event: order_update\ndata: ${JSON.stringify(event)}\n\n`);
  };
  const channel = `user:${req.user!.id}`;
  orderEvents.on(channel, onUpdate);

  const heartbeat = setInterval(() => {
    res.write(': keepalive\n\n');
  }, 15000);

  req.on('close', () => {
    clearInterval(heartbeat);
    orderEvents.off(channel, onUpdate);
  });
});

apiRouter.get('/orders/:id', requireAuth, (req: AuthedRequest, res) => {
  try {
    res.json(getOrder(req.user!, String(req.params.id)));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/orders/:id/cancel', requireAuth, (req: AuthedRequest, res) => {
  try {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : 'Cancelled by user';
    res.json(cancelOrder(req.user!, String(req.params.id), reason));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/orders/:id/advance', requireAuth, (req: AuthedRequest, res) => {
  try {
    const order = getOrder(req.user!, String(req.params.id));
    const event = advanceOrderStatus(order.id);
    if (!event) {
      res.json(order);
      return;
    }
    res.json(getOrder(req.user!, order.id));
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/orders/:id/events', requireAuth, (req: AuthedRequest, res) => {
  try {
    const order = getOrder(req.user!, String(req.params.id));
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(`event: snapshot\ndata: ${JSON.stringify(order)}\n\n`);

    const onUpdate = (event: OrderUpdateEvent) => {
      res.write(`event: order_update\ndata: ${JSON.stringify(event)}\n\n`);
    };
    const channel = `order:${order.id}`;
    orderEvents.on(channel, onUpdate);

    const heartbeat = setInterval(() => res.write(': keepalive\n\n'), 15000);
    req.on('close', () => {
      clearInterval(heartbeat);
      orderEvents.off(channel, onUpdate);
    });
  } catch (err) {
    handleError(res, err);
  }
});

// ── Group Orders (Bonus: shared link where friends add items!) ──────────────
apiRouter.post('/groups', requireAuth, (req: AuthedRequest, res) => {
  try {
    const body = z
      .object({
        restaurant_id: z.string().min(1),
        title: z.string().min(1).max(80).optional(),
      })
      .parse(req.body);

    const db = getDb();
    const rest = db
      .prepare('SELECT id, name, is_open FROM restaurants WHERE UPPER(id) = UPPER(?)')
      .get(body.restaurant_id) as { id: string; name: string; is_open: number } | undefined;

    if (!rest) throw new CommerceError('NOT_FOUND', `Restaurant '${body.restaurant_id}' not found.`, 404);
    if (!rest.is_open) throw new CommerceError('RESTAURANT_CLOSED', `${rest.name} is currently closed.`, 409);

    const code = crypto.randomBytes(3).toString('hex').toUpperCase();
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO group_orders (code, host_user_id, host_name, restaurant_id, title, status, created_at)
      VALUES (?, ?, ?, ?, ?, 'OPEN', ?)
    `).run(code, req.user!.id, req.user!.name, rest.id, body.title || `${req.user!.name}'s Group Order`, now);

    res.status(201).json({ code, share_path: `/?group=${code}`, restaurant: rest });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.get('/groups/:code', (req, res) => {
  try {
    const code = String(req.params.code).toUpperCase();
    const db = getDb();
    const group = db
      .prepare(`
        SELECT g.*, r.name as restaurant_name, r.city, r.cuisine, r.rating, r.is_open
        FROM group_orders g
        JOIN restaurants r ON r.id = g.restaurant_id
        WHERE g.code = ?
      `)
      .get(code) as any;

    if (!group) {
      res.status(404).json({ error: 'NOT_FOUND', message: `Group order '${code}' not found.` });
      return;
    }

    const items = db
      .prepare(`
        SELECT gi.*, d.name as dish_name, d.price, d.veg_type, d.jain_friendly, d.allergens_json, d.spice_level
        FROM group_order_items gi
        JOIN dishes d ON d.id = gi.dish_id
        WHERE gi.group_code = ?
        ORDER BY gi.created_at ASC
      `)
      .all(code) as any[];

    const formattedItems = items.map((i) => ({
      id: i.id,
      participant_name: i.participant_name,
      dish_id: i.dish_id,
      dish_name: i.dish_name,
      veg_type: i.veg_type,
      jain_friendly: i.jain_friendly === 1,
      allergens: JSON.parse(i.allergens_json || '[]'),
      spice_level: i.spice_level,
      quantity: i.quantity,
      unit_price: i.price,
      line_total: i.price * i.quantity,
      diet_note: i.diet_note,
    }));

    const dishes = db
      .prepare('SELECT id, name, veg_type, jain_friendly, spice_level, allergens_json, price, rating FROM dishes WHERE restaurant_id = ? ORDER BY rating DESC')
      .all(group.restaurant_id) as any[];

    res.json({
      group: {
        code: group.code,
        title: group.title,
        host_name: group.host_name,
        restaurant_id: group.restaurant_id,
        restaurant_name: group.restaurant_name,
        city: group.city,
        cuisine: group.cuisine,
        is_open: group.is_open === 1,
        status: group.status,
      },
      items: formattedItems,
      total: formattedItems.reduce((s, i) => s + i.line_total, 0),
      menu: dishes.map((d) => ({
        ...d,
        jain_friendly: d.jain_friendly === 1,
        allergens: JSON.parse(d.allergens_json || '[]'),
      })),
    });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/groups/:code/items', (req, res) => {
  try {
    const code = String(req.params.code).toUpperCase();
    const body = z
      .object({
        participant_name: z.string().min(1).max(60),
        dish_id: z.string().min(1),
        quantity: z.number().int().min(1).max(20).optional().default(1),
        diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).optional(),
        allergens: z.array(z.string()).optional(),
        diet_note: z.string().max(120).optional(),
      })
      .parse(req.body);

    const db = getDb();
    const group = db.prepare('SELECT * FROM group_orders WHERE code = ?').get(code) as any;
    if (!group) throw new CommerceError('NOT_FOUND', 'Group order not found.', 404);

    const dish = db.prepare('SELECT * FROM dishes WHERE id = ? AND restaurant_id = ?').get(body.dish_id, group.restaurant_id) as any;
    if (!dish) throw new CommerceError('NOT_FOUND', 'Dish not found in this group restaurant.', 404);

    const safety = evaluateDishSafety(
      {
        name: dish.name,
        veg_type: dish.veg_type,
        jain_friendly: dish.jain_friendly === 1,
        allergens: JSON.parse(dish.allergens_json || '[]'),
      },
      {
        diet: body.diet || 'nonveg',
        allergens: body.allergens || [],
      }
    );
    if (!safety.safe) {
      throw new CommerceError(
        safety.allergenOk ? 'DIET_VIOLATION' : 'ALLERGEN_VIOLATION',
        `Blocked for ${body.participant_name}: ${safety.reasons.join('; ')}`,
        422
      );
    }

    const id = `gi_${crypto.randomBytes(5).toString('hex')}`;
    db.prepare(`
      INSERT INTO group_order_items (id, group_code, participant_name, dish_id, quantity, diet_note, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, code, body.participant_name.trim(), dish.id, body.quantity, body.diet_note || null, new Date().toISOString());

    res.status(201).json({ ok: true, id });
  } catch (err) {
    handleError(res, err);
  }
});

apiRouter.post('/groups/:code/import', requireAuth, (req: AuthedRequest, res) => {
  try {
    const code = String(req.params.code).toUpperCase();
    const db = getDb();
    const items = db
      .prepare('SELECT dish_id, quantity, participant_name FROM group_order_items WHERE group_code = ?')
      .all(code) as Array<{ dish_id: string; quantity: number; participant_name: string }>;

    if (items.length === 0) {
      throw new CommerceError('EMPTY_CART', 'No items in this group order yet.', 400);
    }

    const added: string[] = [];
    const skipped: Array<{ dish_id: string; reason: string }> = [];

    clearCart(req.user!);
    for (const item of items) {
      try {
        addToCart(req.user!, {
          dish_id: item.dish_id,
          quantity: item.quantity,
          notes: `For ${item.participant_name}`,
          replace_cart: true,
        });
        added.push(item.dish_id);
      } catch (err) {
        skipped.push({
          dish_id: item.dish_id,
          reason: err instanceof CommerceError ? err.message : 'Blocked',
        });
      }
    }

    res.json({ cart: viewCart(req.user!), added, skipped });
  } catch (err) {
    handleError(res, err);
  }
});

// ── Genie Streaming Chat API (M4 + G1) ──────────────────────────────────────
apiRouter.get('/chat/sessions', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const rows = db
    .prepare('SELECT id, title, updated_at FROM chat_sessions WHERE user_id = ? ORDER BY updated_at DESC LIMIT 20')
    .all(req.user!.id);
  res.json({ sessions: rows });
});

apiRouter.get('/chat/sessions/:id', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const session = db
    .prepare('SELECT * FROM chat_sessions WHERE id = ? AND user_id = ?')
    .get(String(req.params.id), req.user!.id) as any;
  if (!session) {
    res.status(404).json({ error: 'NOT_FOUND', message: 'Chat session not found.' });
    return;
  }
  const messages = db
    .prepare('SELECT id, role, content, meta_json, created_at FROM chat_messages WHERE session_id = ? ORDER BY created_at ASC')
    .all(session.id) as any[];
  res.json({
    session: { id: session.id, title: session.title, context: JSON.parse(session.context_json || '{}') },
    messages: messages.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      meta: JSON.parse(m.meta_json || '{}'),
      created_at: m.created_at,
    })),
  });
});

apiRouter.post('/chat', requireAuth, async (req: AuthedRequest, res) => {
  const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  if (!message) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Message cannot be empty.' });
    return;
  }

  const db = getDb();
  const now = new Date().toISOString();
  let sessionId = typeof req.body?.session_id === 'string' && req.body.session_id.trim() ? req.body.session_id.trim() : '';
  let context: ChatContext = {};
  let history: Array<{ role: 'user' | 'assistant'; content: string }> = [];

  if (sessionId) {
    const existing = db
      .prepare('SELECT * FROM chat_sessions WHERE id = ? AND user_id = ?')
      .get(sessionId, req.user!.id) as any;
    if (existing) {
      context = JSON.parse(existing.context_json || '{}');
      const prevMsgs = db
        .prepare('SELECT role, content FROM chat_messages WHERE session_id = ? ORDER BY created_at ASC LIMIT 12')
        .all(sessionId) as Array<{ role: 'user' | 'assistant'; content: string }>;
      history = prevMsgs;
    } else {
      sessionId = '';
    }
  }

  if (!sessionId) {
    sessionId = `chs_${crypto.randomBytes(6).toString('hex')}`;
    db.prepare(`
      INSERT INTO chat_sessions (id, user_id, title, context_json, created_at, updated_at)
      VALUES (?, ?, ?, '{}', ?, ?)
    `).run(sessionId, req.user!.id, message.slice(0, 60), now, now);
  }

  // Persist user message
  db.prepare(`
    INSERT INTO chat_messages (id, session_id, role, content, meta_json, created_at)
    VALUES (?, ?, 'user', ?, '{}', ?)
  `).run(`msg_${crypto.randomBytes(6).toString('hex')}`, sessionId, message, now);

  const wantsStream = req.body?.stream !== false && String(req.headers.accept || '').includes('text/event-stream');
  const port = req.socket.localPort || CONFIG.port;
  const mcpUrl = `http://127.0.0.1:${port}/mcp`;

  if (!wantsStream) {
    try {
      const result = await runGenieTurn({
        user: req.user!,
        token: req.token!,
        mcpUrl,
        message,
        history,
        context,
      });
      const doneAt = new Date().toISOString();
      db.prepare('UPDATE chat_sessions SET context_json = ?, updated_at = ? WHERE id = ?').run(
        JSON.stringify(result.context),
        doneAt,
        sessionId
      );
      db.prepare(`
        INSERT INTO chat_messages (id, session_id, role, content, meta_json, created_at)
        VALUES (?, ?, 'assistant', ?, ?, ?)
      `).run(
        `msg_${crypto.randomBytes(6).toString('hex')}`,
        sessionId,
        result.reply,
        JSON.stringify({
          tool_trace: result.tool_trace,
          preview: result.preview,
          order: result.order,
          provider: result.provider,
          model: result.model,
        }),
        doneAt
      );
      res.json({ session_id: sessionId, ...result });
    } catch (err) {
      handleError(res, err);
    }
    return;
  }

  // SSE Streaming response (G1)
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });

  const sendEvent = (event: string, data: unknown) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  sendEvent('session', { session_id: sessionId });

  try {
    const result = await runGenieTurn({
      user: req.user!,
      token: req.token!,
      mcpUrl,
      message,
      history,
      context,
      emit: (ev) => {
        if (ev.type !== 'done') {
          sendEvent(ev.type, ev);
        }
      },
    });

    const doneAt = new Date().toISOString();
    db.prepare('UPDATE chat_sessions SET context_json = ?, updated_at = ? WHERE id = ?').run(
      JSON.stringify(result.context),
      doneAt,
      sessionId
    );
    db.prepare(`
      INSERT INTO chat_messages (id, session_id, role, content, meta_json, created_at)
      VALUES (?, ?, 'assistant', ?, ?, ?)
    `).run(
      `msg_${crypto.randomBytes(6).toString('hex')}`,
      sessionId,
      result.reply,
      JSON.stringify({
        tool_trace: result.tool_trace,
        preview: result.preview,
        order: result.order,
        provider: result.provider,
        model: result.model,
      }),
      doneAt
    );

    sendEvent('done', { session_id: sessionId, ...result });
    res.end();
  } catch (err) {
    console.error('[Chat SSE Error]', err);
    sendEvent('error', { message: err instanceof Error ? err.message : 'Agent error' });
    res.end();
  }
});
