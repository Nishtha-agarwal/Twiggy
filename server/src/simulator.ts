import { EventEmitter } from 'node:events';
import { CONFIG, ORDER_STATUS_FLOW, type OrderStatus } from './config.js';
import { getDb } from './db.js';

export interface OrderUpdateEvent {
  order_id: string;
  user_id: string;
  status: OrderStatus;
  note: string;
  timestamp: string;
  restaurant_name: string;
  eta_minutes: number;
}

const STATUS_NOTES: Record<OrderStatus, string> = {
  PLACED: 'Order received by Twiggy',
  ACCEPTED: 'Restaurant accepted your order and started prep queue',
  PREPARING: 'Chef is freshly preparing your dishes',
  OUT_FOR_DELIVERY: 'Delivery partner picked up your order and is on the way',
  DELIVERED: 'Delivered safely — enjoy your meal!',
  CANCELLED: 'Order cancelled',
};

export const orderEvents = new EventEmitter();
orderEvents.setMaxListeners(200);

const activeTimers = new Map<string, NodeJS.Timeout>();

export function clearOrderTimer(orderId: string): void {
  const existing = activeTimers.get(orderId);
  if (existing) {
    clearTimeout(existing);
    activeTimers.delete(orderId);
  }
}

export function clearAllOrderTimers(): void {
  for (const timer of activeTimers.values()) {
    clearTimeout(timer);
  }
  activeTimers.clear();
}

export function emitOrderUpdate(event: OrderUpdateEvent): void {
  orderEvents.emit(`order:${event.order_id}`, event);
  orderEvents.emit(`user:${event.user_id}`, event);
}

/**
 * Advances an active order by exactly one step along:
 * PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED
 */
export function advanceOrderStatus(orderId: string): OrderUpdateEvent | null {
  const db = getDb();
  const row = db
    .prepare('SELECT id, user_id, status, restaurant_name, eta_minutes FROM orders WHERE id = ?')
    .get(orderId) as
    | { id: string; user_id: string; status: OrderStatus; restaurant_name: string; eta_minutes: number }
    | undefined;

  if (!row) {
    clearOrderTimer(orderId);
    return null;
  }

  const idx = ORDER_STATUS_FLOW.indexOf(row.status as (typeof ORDER_STATUS_FLOW)[number]);
  if (idx === -1 || idx >= ORDER_STATUS_FLOW.length - 1) {
    clearOrderTimer(orderId);
    return null;
  }

  const nextStatus = ORDER_STATUS_FLOW[idx + 1];
  const now = new Date().toISOString();
  const note = STATUS_NOTES[nextStatus];

  db.prepare('UPDATE orders SET status = ?, updated_at = ? WHERE id = ?').run(nextStatus, now, orderId);
  db.prepare('INSERT INTO order_events (order_id, status, note, timestamp) VALUES (?, ?, ?, ?)').run(
    orderId,
    nextStatus,
    note,
    now
  );

  const event: OrderUpdateEvent = {
    order_id: row.id,
    user_id: row.user_id,
    status: nextStatus,
    note,
    timestamp: now,
    restaurant_name: row.restaurant_name,
    eta_minutes: nextStatus === 'DELIVERED' ? 0 : Math.max(4, Math.round(row.eta_minutes * (1 - (idx + 1) * 0.23))),
  };

  emitOrderUpdate(event);

  if (nextStatus !== 'DELIVERED') {
    scheduleOrderSimulation(orderId);
  } else {
    clearOrderTimer(orderId);
  }

  return event;
}

/**
 * Schedules the next automated lifecycle tick for an order.
 * Uses unref() so background timers never block clean test/process exit.
 */
export function scheduleOrderSimulation(orderId: string, delayMs = CONFIG.orderSimStepMs): void {
  clearOrderTimer(orderId);
  if (delayMs <= 0) return;
  const timer = setTimeout(() => {
    try {
      advanceOrderStatus(orderId);
    } catch {
      clearOrderTimer(orderId);
    }
  }, delayMs);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }
  activeTimers.set(orderId, timer);
}

/**
 * Resumes simulators for any in-flight orders on server restart.
 */
export function resumeActiveOrderSimulators(): void {
  const db = getDb();
  const rows = db
    .prepare("SELECT id FROM orders WHERE status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY')")
    .all() as Array<{ id: string }>;
  for (const row of rows) {
    scheduleOrderSimulation(row.id);
  }
}
