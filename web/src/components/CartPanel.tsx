import { useState } from 'react';
import { AlertTriangle, Clock, ShieldCheck, ShoppingBag, Trash2 } from 'lucide-react';
import type { CartSummary, OrderPreview } from '../types';

interface CartPanelProps {
  cart: CartSummary | null;
  preview: OrderPreview | null;
  onUpdateQty: (dishId: string, qty: number) => Promise<void>;
  onClear: () => Promise<void>;
  onPreview: () => Promise<OrderPreview | null>;
  onPlaceOrder: (confirmationId: string, highValueAck: boolean) => Promise<void>;
}

export function CartPanel({ cart, preview, onUpdateQty, onClear, onPreview, onPlaceOrder }: CartPanelProps) {
  const [busy, setBusy] = useState(false);
  const [highValueStep, setHighValueStep] = useState(false);

  const handlePreview = async () => {
    setBusy(true);
    setHighValueStep(false);
    try {
      await onPreview();
    } finally {
      setBusy(false);
    }
  };

  const handlePlace = async () => {
    if (!preview) return;
    if (preview.requires_high_value_confirmation && !highValueStep) {
      setHighValueStep(true);
      return;
    }
    setBusy(true);
    try {
      await onPlaceOrder(preview.confirmation_id, highValueStep);
      setHighValueStep(false);
    } finally {
      setBusy(false);
    }
  };

  const empty = !cart || cart.items.length === 0;
  const pct = cart && cart.user_budget > 0 ? Math.min(100, Math.round((cart.total / cart.user_budget) * 100)) : 0;

  return (
    <aside className="card cart-panel" aria-label="Live cart">
      <div className="cart-head">
        <h2>Live Cart</h2>
        {!empty && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClear} title="Clear cart">
            <Trash2 size={14} /> Clear
          </button>
        )}
      </div>

      {empty ? (
        <div className="cart-empty">
          <ShoppingBag size={30} style={{ opacity: 0.35, marginBottom: 8 }} />
          <div style={{ fontWeight: 600, color: 'var(--ink-secondary)', marginBottom: 4 }}>Your cart is empty</div>
          <div style={{ fontSize: '0.82rem' }}>Ask Genie to build an order or add dishes from Browse.</div>
        </div>
      ) : (
        <>
          {cart.restaurant && (
            <div style={{ padding: '9px 11px', background: 'var(--bg-subtle)', borderRadius: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                <span style={{ fontWeight: 700, fontSize: '0.9rem' }}>{cart.restaurant.name}</span>
                <span className={`badge ${cart.restaurant.is_open ? 'badge-safe' : 'badge-danger'}`}>
                  {cart.restaurant.is_open ? 'Open' : 'Closed'}
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.76rem', color: 'var(--ink-muted)', marginTop: 3 }}>
                <Clock size={12} />
                <span>
                  ETA ~{cart.eta_minutes} min ({cart.prep_minutes}m prep + {cart.travel_minutes}m travel)
                </span>
              </div>
            </div>
          )}

          <div>
            {cart.items.map((item) => (
              <div key={item.dish_id} className="cart-item">
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span className={`diet-dot ${item.veg_type}`} />
                    <span style={{ fontWeight: 600, fontSize: '0.86rem' }}>{item.name}</span>
                  </div>
                  <div style={{ fontSize: '0.74rem', color: 'var(--ink-muted)', marginTop: 2 }}>
                    <span className="mono">₹{item.unit_price}</span> · spice {item.spice_level}/5
                    {item.jain_friendly ? ' · Jain' : ''}
                  </div>
                  {item.notes && (
                    <div style={{ fontSize: '0.72rem', color: 'var(--accent)', marginTop: 2 }}>{item.notes}</div>
                  )}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
                  <div className="qty-stepper">
                    <button type="button" onClick={() => onUpdateQty(item.dish_id, item.quantity - 1)} aria-label="Decrease quantity">−</button>
                    <span className="mono" style={{ fontSize: '0.8rem', minWidth: 16, textAlign: 'center' }}>{item.quantity}</span>
                    <button type="button" onClick={() => onUpdateQty(item.dish_id, item.quantity + 1)} aria-label="Increase quantity">+</button>
                  </div>
                  <span className="mono" style={{ fontSize: '0.8rem', fontWeight: 600 }}>₹{item.line_total}</span>
                </div>
              </div>
            ))}
          </div>

          <div className="budget-meter">
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.76rem', fontWeight: 600 }}>
              <span>Budget</span>
              <span className="mono">
                ₹{cart.total} / ₹{cart.user_budget}
              </span>
            </div>
            <div className="budget-bar">
              <div
                className={`budget-fill ${cart.requires_high_value_confirmation ? 'high-value' : cart.over_budget ? 'over' : ''}`}
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>

          {cart.requires_high_value_confirmation && (
            <div className="preview-warning" style={{ marginTop: 0, display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>Exceeds ₹{cart.high_value_threshold}. Double confirmation required before placing.</span>
            </div>
          )}

          {!cart.has_safety_issues && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.76rem', color: 'var(--safe)', fontWeight: 600 }}>
              <ShieldCheck size={14} /> Verified diet &amp; allergen safe
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <div className="bill-row">
              <span>Subtotal</span>
              <span className="mono">₹{cart.subtotal}</span>
            </div>
            <div className="bill-row">
              <span>Delivery fee</span>
              <span className="mono">{cart.delivery_fee === 0 ? 'FREE' : `₹${cart.delivery_fee}`}</span>
            </div>
            <div className="bill-row">
              <span>GST (5%)</span>
              <span className="mono">₹{cart.tax}</span>
            </div>
            <div className="bill-row total">
              <span>Total</span>
              <span className="mono">₹{cart.total}</span>
            </div>
          </div>

          {!preview ? (
            <button id="cart-preview-btn" type="button" className="btn btn-primary" disabled={busy || !cart.restaurant?.is_open} onClick={handlePreview}>
              {busy ? 'Generating preview…' : 'Preview order'}
            </button>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontSize: '0.72rem', color: 'var(--ink-muted)', textAlign: 'center' }}>
                Confirmation <span className="mono">{preview.confirmation_id}</span> ready
              </div>
              <button id="cart-place-btn" type="button" className={highValueStep ? 'btn btn-danger' : 'btn btn-safe'} disabled={busy} onClick={handlePlace}>
                {busy
                  ? 'Placing…'
                  : highValueStep
                  ? `Confirm AGAIN: Place ₹${preview.cart.total}`
                  : preview.requires_high_value_confirmation
                  ? `Step 1/2: Approve ₹${preview.cart.total}`
                  : `Confirm & Place · ₹${preview.cart.total}`}
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={handlePreview} disabled={busy}>
                Refresh preview
              </button>
            </div>
          )}
        </>
      )}
    </aside>
  );
}
