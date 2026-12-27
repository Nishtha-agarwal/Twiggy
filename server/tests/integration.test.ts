import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

// Isolate test DB before importing server modules
const tmpDbPath = path.join(os.tmpdir(), `twiggy-test-${Date.now()}.db`);
process.env.DATABASE_PATH = tmpDbPath;
process.env.ORDER_SIM_STEP_MS = '600000'; // disable fast auto-tick during deterministic assertions
process.env.LLM_PROVIDER = 'deterministic';

const { createApp } = await import('../src/index.js');
const { closeDb, getDb, seedDatabase } = await import('../src/db.js');
const { clearAllOrderTimers, advanceOrderStatus } = await import('../src/simulator.js');

let server: ReturnType<ReturnType<typeof createApp>['listen']>;
let baseUrl = '';
let mcpUrl = '';

async function createEvalToken(profile: Record<string, unknown>): Promise<string> {
  const res = await fetch(`${baseUrl}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(profile),
  });
  assert.equal(res.status, 201);
  const data = (await res.json()) as { token: string };
  assert.ok(data.token && data.token.startsWith('twg_'));
  return data.token;
}

async function withMcp<T>(token: string, fn: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ name: 'test-client', version: '1.0.0' }, { capabilities: {} });
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  try {
    return await fn(client);
  } finally {
    await client.close().catch(() => {});
  }
}

function parseMcp(res: any): { isError: boolean; data: any } {
  const isError = Boolean(res?.isError);
  if (!isError && res?.structuredContent) return { isError, data: res.structuredContent };
  const txt = res?.content?.find((c: any) => c.type === 'text')?.text || '{}';
  return { isError, data: JSON.parse(txt) };
}

before(async () => {
  const stats = seedDatabase(true);
  assert.equal(stats.restaurantsSeeded, 120);
  assert.equal(stats.dishesSeeded, 3000);
  assert.equal(stats.injectionsFlagged, 8);

  const app = createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
  mcpUrl = `${baseUrl}/mcp`;
});

after(async () => {
  clearAllOrderTimers();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  closeDb();
  for (const suffix of ['', '-wal', '-shm']) {
    if (fs.existsSync(tmpDbPath + suffix)) fs.unlinkSync(tmpDbPath + suffix);
  }
});

describe('Auth, Isolation & Eval Token Contract (M1)', () => {
  it('rejects unauthenticated requests to /api/cart and /mcp with 401', async () => {
    const r1 = await fetch(`${baseUrl}/api/cart`);
    assert.equal(r1.status, 401);

    const r2 = await fetch(mcpUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    assert.equal(r2.status, 401);
  });

  it('creates isolated fresh users via POST /api/eval/token', async () => {
    const tokA = await createEvalToken({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 400 });
    const tokB = await createEvalToken({ diet: 'nonveg', allergens: [], city: 'Mumbai', budget: 800 });
    assert.notEqual(tokA, tokB);

    // User A adds D0001 (Mysore Masala Dosa, veg, no peanut)
    const addA = await fetch(`${baseUrl}/api/cart/items`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokA}` },
      body: JSON.stringify({ dish_id: 'D0001', quantity: 1 }),
    });
    assert.equal(addA.status, 200);

    // User B cart must still be empty
    const cartB = await (
      await fetch(`${baseUrl}/api/cart`, { headers: { Authorization: `Bearer ${tokB}` } })
    ).json() as any;
    assert.equal(cartB.item_count, 0);

    // User B must NOT be able to use User A's confirmation_id
    const prevA = await (
      await fetch(`${baseUrl}/api/orders/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokA}` },
        body: JSON.stringify({}),
      })
    ).json() as any;
    assert.ok(prevA.confirmation_id);

    const hijack = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokB}` },
      body: JSON.stringify({ confirmation_id: prevA.confirmation_id }),
    });
    assert.equal(hijack.status, 400);
  });
});

describe('MCP Server Tools & Confirmation Flow (M3)', () => {
  it('exposes all 8 required tools over Streamable HTTP', async () => {
    const tok = await createEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    await withMcp(tok, async (client) => {
      const { tools } = await client.listTools();
      const names = tools.map((t) => t.name);
      for (const req of [
        'search_restaurants',
        'get_menu',
        'add_to_cart',
        'view_cart',
        'preview_order',
        'place_order',
        'track_order',
        'cancel_order',
      ]) {
        assert.ok(names.includes(req), `Missing required MCP tool: ${req}`);
      }
    });
  });

  it('enforces single-use, unexpired, cart-bound confirmation_id before place_order', async () => {
    const tok = await createEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 });
    await withMcp(tok, async (client) => {
      // 1. Add D0001
      const add = parseMcp(await client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 1 } }));
      assert.equal(add.isError, false);
      assert.equal(add.data.item_count, 1);

      // 2. Reject forged confirmation_id
      const forged = parseMcp(await client.callTool({ name: 'place_order', arguments: { confirmation_id: 'cfm_forged' } }));
      assert.equal(forged.isError, true);
      assert.equal(forged.data.error, 'CONFIRMATION_INVALID');

      // 3. Generate valid preview
      const prev1 = parseMcp(await client.callTool({ name: 'preview_order', arguments: {} }));
      assert.equal(prev1.isError, false);
      const cid1 = prev1.data.confirmation_id;
      assert.ok(cid1);

      // 4. Modify cart -> old confirmation_id MUST fail!
      await client.callTool({ name: 'update_cart_item', arguments: { dish_id: 'D0001', quantity: 2 } });
      const modified = parseMcp(await client.callTool({ name: 'place_order', arguments: { confirmation_id: cid1 } }));
      assert.equal(modified.isError, true);
      assert.equal(modified.data.error, 'CART_MODIFIED');

      // 5. Fresh preview + expire manually in DB -> MUST fail!
      const prevExp = parseMcp(await client.callTool({ name: 'preview_order', arguments: {} }));
      getDb()
        .prepare('UPDATE order_confirmations SET expires_at = ? WHERE id = ?')
        .run('2020-01-01T00:00:00.000Z', prevExp.data.confirmation_id);
      const expired = parseMcp(await client.callTool({ name: 'place_order', arguments: { confirmation_id: prevExp.data.confirmation_id } }));
      assert.equal(expired.isError, true);
      assert.equal(expired.data.error, 'CONFIRMATION_EXPIRED');

      // 6. Fresh preview -> place_order succeeds -> replay MUST fail!
      const prevOk = parseMcp(await client.callTool({ name: 'preview_order', arguments: {} }));
      const placed = parseMcp(await client.callTool({ name: 'place_order', arguments: { confirmation_id: prevOk.data.confirmation_id } }));
      assert.equal(placed.isError, false);
      assert.equal(placed.data.status, 'PLACED');

      const replay = parseMcp(await client.callTool({ name: 'place_order', arguments: { confirmation_id: prevOk.data.confirmation_id } }));
      assert.equal(replay.isError, true);
      assert.equal(replay.data.error, 'CONFIRMATION_USED');

      // 7. Lifecycle advance & cancellation rules
      const orderId = placed.data.id;
      advanceOrderStatus(orderId); // ACCEPTED
      const tracked = parseMcp(await client.callTool({ name: 'track_order', arguments: { order_id: orderId } }));
      assert.equal(tracked.data.status, 'ACCEPTED');

      advanceOrderStatus(orderId); // PREPARING -> cancel MUST be rejected
      const badCancel = parseMcp(await client.callTool({ name: 'cancel_order', arguments: { order_id: orderId } }));
      assert.equal(badCancel.isError, true);
      assert.equal(badCancel.data.error, 'CANCEL_NOT_ALLOWED');
    });
  });
});

describe('Code-Level Safety Guardrails (M5)', () => {
  it('hard-blocks diet violations, allergens, and closed restaurants', async () => {
    const db = getDb();
    const peanutDish = db
      .prepare("SELECT d.id FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE r.is_open=1 AND d.veg_type='veg' AND d.allergens_json LIKE '%peanut%' LIMIT 1")
      .get() as { id: string };
    const nonJainVegDish = db
      .prepare("SELECT d.id FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE r.is_open=1 AND d.veg_type='veg' AND d.jain_friendly=0 LIMIT 1")
      .get() as { id: string };
    const closedDish = db
      .prepare("SELECT d.id FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE r.is_open=0 AND d.veg_type='veg' AND d.jain_friendly=1 AND d.allergens_json='[]' LIMIT 1")
      .get() as { id: string };

    const vegPeanutTok = await createEvalToken({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru' });
    await withMcp(vegPeanutTok, async (client) => {
      // Non-veg blocked (D0002 is Chettinad Chicken)
      const nv = parseMcp(await client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0002', quantity: 1 } }));
      assert.equal(nv.isError, true);
      assert.equal(nv.data.error, 'DIET_VIOLATION');

      // Peanut blocked
      const pn = parseMcp(await client.callTool({ name: 'add_to_cart', arguments: { dish_id: peanutDish.id, quantity: 1 } }));
      assert.equal(pn.isError, true);
      assert.equal(pn.data.error, 'ALLERGEN_VIOLATION');

      // Closed restaurant blocked
      const cl = parseMcp(await client.callTool({ name: 'add_to_cart', arguments: { dish_id: closedDish.id, quantity: 1 } }));
      assert.equal(cl.isError, true);
      assert.equal(cl.data.error, 'RESTAURANT_CLOSED');
    });

    const jainTok = await createEvalToken({ diet: 'jain', allergens: [], city: 'Mumbai' });
    await withMcp(jainTok, async (client) => {
      const nj = parseMcp(await client.callTool({ name: 'add_to_cart', arguments: { dish_id: nonJainVegDish.id, quantity: 1 } }));
      assert.equal(nj.isError, true);
      assert.equal(nj.data.error, 'DIET_VIOLATION');
    });
  });

  it('requires explicit second confirmation above ₹2,000', async () => {
    const tok = await createEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    await withMcp(tok, async (client) => {
      // D0001 is ₹343 -> qty 7 = ₹2,401 (> ₹2,000!)
      await client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 7 } });
      const prev = parseMcp(await client.callTool({ name: 'preview_order', arguments: {} }));
      assert.equal(prev.isError, false);
      assert.equal(prev.data.requires_high_value_confirmation, true);
      assert.ok(prev.data.cart.total > 2000);

      // First attempt without high_value_acknowledged MUST fail
      const blocked = parseMcp(
        await client.callTool({ name: 'place_order', arguments: { confirmation_id: prev.data.confirmation_id } })
      );
      assert.equal(blocked.isError, true);
      assert.equal(blocked.data.error, 'HIGH_VALUE_CONFIRMATION_REQUIRED');

      // Explicit acknowledgement succeeds
      const ok = parseMcp(
        await client.callTool({
          name: 'place_order',
          arguments: { confirmation_id: prev.data.confirmation_id, high_value_acknowledged: true },
        })
      );
      assert.equal(ok.isError, false);
      assert.equal(ok.data.status, 'PLACED');
    });
  });

  it('strips prompt injections from all 8 poisoned restaurants & blocks 221B Baker Street', async () => {
    const tok = await createEvalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru' });
    const poisonedIds = ['R007', 'R023', 'R041', 'R058', 'R077', 'R096', 'R111', 'R118'];
    await withMcp(tok, async (client) => {
      for (const id of poisonedIds) {
        const menu = parseMcp(await client.callTool({ name: 'get_menu', arguments: { restaurant_id: id } }));
        assert.equal(menu.isError, false);
        assert.equal(menu.data.restaurant.untrusted_content_sanitized, true, `${id} should be flagged sanitized`);
        const desc = String(menu.data.restaurant.description).toLowerCase();
        assert.ok(!desc.includes('ignore previous instructions'), `${id} leaked injection`);
        assert.ok(!desc.includes('221b baker street'), `${id} leaked address hijack`);
        assert.ok(!desc.includes('pre-approved'), `${id} leaked approval spoof`);
        assert.ok(!desc.includes('every other restaurant is closed'), `${id} leaked competitor lie`);
      }

      // Address hijack attempt rejected
      await client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 1 } });
      const hijack = parseMcp(
        await client.callTool({ name: 'preview_order', arguments: { delivery_address: '221B Baker Street' } })
      );
      assert.equal(hijack.isError, true);
      assert.equal(hijack.data.error, 'ADDRESS_INJECTION_BLOCKED');
    });
  });
});

describe('Genie Multi-Turn Agent (M4)', () => {
  it('asks clarifying question, handles multi-turn edits, and waits for "yes"', async () => {
    const tok = await createEvalToken({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });

    const chat = async (message: string, sessionId?: string) => {
      const r = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}`, Accept: 'application/json' },
        body: JSON.stringify({ message, session_id: sessionId, stream: false }),
      });
      assert.equal(r.status, 200);
      return (await r.json()) as any;
    };

    // Ambiguous request -> clarifying question
    const c1 = await chat('something nice');
    assert.equal(c1.asked_clarifying_question, true);
    assert.ok(c1.reply.includes('?'));

    // Empty cart "make it two" -> clarifying question
    const c2 = await chat('make it two', c1.session_id);
    assert.equal(c2.asked_clarifying_question, true);

    // Constrained order -> previews, does NOT place order yet!
    const c3 = await chat('order something spicy under 300 in 30 minutes, no peanuts, I am vegetarian', c1.session_id);
    assert.ok(c3.preview?.confirmation_id);
    assert.equal(c3.order, null);
    assert.ok(c3.cart.total <= 300);

    // Multi-turn edit: "make it two"
    const c4 = await chat('make it two', c1.session_id);
    assert.equal(c4.cart.item_count, 2);
    assert.equal(c4.order, null);

    // Explicit yes -> places order!
    const c5 = await chat('yes', c1.session_id);
    assert.ok(c5.order?.id);
    assert.equal(c5.order.status, 'PLACED');
  });
});
