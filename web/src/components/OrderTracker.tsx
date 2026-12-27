import { Check, FastForward, Package, XCircle } from 'lucide-react';
import type { OrderView } from '../types';

const FLOW = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const;

interface OrderTrackerProps {
  orders: OrderView[];
  onCancel: (orderId: string) => Promise<void>;
  onAdvance: (orderId: string) => Promise<void>;
  onReorder: (order: OrderView) => Promise<void>;
}

export function OrderTracker({ orders, onCancel, onAdvance, onReorder }: OrderTrackerProps) {
  if (orders.length === 0) {
    return (
      <div className="card" style={{ padding: 48, textAlign: 'center', color: 'var(--ink-muted)' }}>
        <Package size={36} style={{ opacity: 0.35, marginBottom: 10 }} />
        <div style={{ fontWeight: 700, color: 'var(--ink-secondary)', marginBottom: 4 }}>No orders yet</div>
        <div>Place an order via Genie Chat or Browse to watch live status updates stream here.</div>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {orders.map((order) => {
        const isCancelled = order.status === 'CANCELLED';
        const stepIdx = FLOW.indexOf(order.status as (typeof FLOW)[number]);
        const canCancel = order.status === 'PLACED' || order.status === 'ACCEPTED';
        const canAdvance = !isCancelled && order.status !== 'DELIVERED';

        return (
          <article key={order.id} className="card" style={{ padding: 20 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span className="mono" style={{ fontWeight: 700, fontSize: '1rem' }}>{order.id}</span>
                  <span className={`badge ${isCancelled ? 'badge-danger' : order.status === 'DELIVERED' ? 'badge-safe' : 'badge-accent'}`}>
                    {order.status}
                  </span>
                </div>
                <div style={{ fontSize: '0.86rem', color: 'var(--ink-secondary)', marginTop: 3 }}>
                  <strong>{order.restaurant_name}</strong> · {order.city} · {order.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}
                </div>
                <div style={{ fontSize: '0.76rem', color: 'var(--ink-muted)', marginTop: 2 }}>
                  Deliver to: {order.delivery_address} · confirmation <span className="mono">{order.confirmation_id}</span>
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div className="mono" style={{ fontWeight: 700, fontSize: '1.1rem' }}>₹{order.total}</div>
                {order.eta_minutes > 0 && (
                  <div style={{ fontSize: '0.78rem', color: 'var(--safe)', fontWeight: 600 }}>ETA ~{order.eta_minutes} min</div>
                )}
              </div>
            </div>

            {!isCancelled ? (
              <div className="stepper">
                {FLOW.map((stage, i) => {
                  const done = i < stepIdx || order.status === 'DELIVERED';
                  const active = i === stepIdx && order.status !== 'DELIVERED';
                  return (
                    <div key={stage} className={`step-node ${done ? 'done' : active ? 'active' : ''}`}>
                      <div className="step-circle">{done ? <Check size={13} /> : i + 1}</div>
                      <div className="step-label">{stage.replace(/_/g, ' ')}</div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="preview-warning" style={{ background: 'var(--danger-soft)', borderColor: 'var(--danger-border)', color: 'var(--danger)', display: 'flex', gap: 8, alignItems: 'center' }}>
                <XCircle size={15} /> Cancelled: {order.cancel_reason || 'Cancelled by user'}
              </div>
            )}

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
              {canAdvance && (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => onAdvance(order.id)}>
                  <FastForward size={13} /> Simulate next step
                </button>
              )}
              {canCancel && (
                <button type="button" className="btn btn-danger btn-sm" onClick={() => onCancel(order.id)}>
                  Cancel order
                </button>
              )}
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => onReorder(order)}>
                Reorder
              </button>
            </div>
          </article>
        );
      })}
    </div>
  );
}
