import { useEffect, useState } from 'react';
import { Check, Copy, Plus, ShoppingBag, Users } from 'lucide-react';
import { api } from '../api';
import type { User } from '../types';

interface GroupOrderViewProps {
  user: User;
  initialCode?: string;
  onImportComplete: () => Promise<void>;
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void;
}

export function GroupOrderView({ user, initialCode, onImportComplete, onToast }: GroupOrderViewProps) {
  const [code, setCode] = useState(initialCode || '');
  const [lookupCode, setLookupCode] = useState(initialCode || '');
  const [restId, setRestId] = useState('R001');
  const [title, setTitle] = useState(`${user.name.split(' ')[0]}'s Team Lunch`);
  const [groupData, setGroupData] = useState<Awaited<ReturnType<typeof api.getGroup>> | null>(null);
  const [copied, setCopied] = useState(false);

  // Friend item form
  const [friendName, setFriendName] = useState('Priya');
  const [friendDiet, setFriendDiet] = useState('veg');
  const [selectedDish, setSelectedDish] = useState('');

  const loadGroup = async (targetCode: string) => {
    try {
      const data = await api.getGroup(targetCode);
      setGroupData(data);
      setCode(data.group.code);
      if (data.menu[0] && !selectedDish) setSelectedDish(data.menu[0].id);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Group not found', 'error');
    }
  };

  useEffect(() => {
    if (initialCode) loadGroup(initialCode);
  }, [initialCode]);

  const handleCreate = async () => {
    try {
      const res = await api.createGroup(restId, title);
      setLookupCode(res.code);
      await loadGroup(res.code);
      onToast(`Group order ${res.code} created! Share the link with friends.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not create group order', 'error');
    }
  };

  const handleAddFriendItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!groupData || !selectedDish) return;
    try {
      await api.addGroupItem(groupData.group.code, {
        participant_name: friendName,
        dish_id: selectedDish,
        quantity: 1,
        diet: friendDiet,
      });
      await loadGroup(groupData.group.code);
      onToast(`Added item for ${friendName}!`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Blocked by guardrail', 'error');
    }
  };

  const handleImport = async () => {
    if (!groupData) return;
    try {
      const res = await api.importGroup(groupData.group.code);
      await onImportComplete();
      const skipMsg = res.skipped.length ? ` (${res.skipped.length} skipped by your diet/allergen safety rules)` : '';
      onToast(`Imported ${res.added.length} item(s) to your cart${skipMsg}`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not import group items', 'error');
    }
  };

  const shareUrl = groupData ? `${window.location.origin}/?group=${groupData.group.code}` : '';

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.3fr)', gap: 20, alignItems: 'start' }}>
      <div className="card" style={{ padding: 22 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
          <Users size={20} color="var(--accent)" />
          <h1 style={{ fontFamily: 'var(--font-display)', fontSize: '1.35rem', margin: 0 }}>Group Orders</h1>
        </div>
        <p style={{ color: 'var(--ink-secondary)', fontSize: '0.86rem', marginTop: 0 }}>
          Start a shared link for friends or teammates. Each participant adds items checked against their own diet rules, then you import safe items into your cart.
        </p>

        <div className="form-field">
          <label>Group title</label>
          <input className="field-input" value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="form-field">
          <label>Restaurant ID (e.g. R001, R002, R007)</label>
          <input className="field-input mono" value={restId} onChange={(e) => setRestId(e.target.value.toUpperCase())} />
        </div>
        <button type="button" className="btn btn-primary" style={{ width: '100%' }} onClick={handleCreate}>
          Create shareable group order
        </button>

        <div style={{ marginTop: 22, paddingTop: 18, borderTop: '1px solid var(--border)' }}>
          <label style={{ fontSize: '0.76rem', fontWeight: 700, textTransform: 'uppercase', color: 'var(--ink-secondary)' }}>
            Or join existing code
          </label>
          <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
            <input className="field-input mono" style={{ flex: 1 }} placeholder="AB12CD" value={lookupCode} onChange={(e) => setLookupCode(e.target.value.toUpperCase())} />
            <button type="button" className="btn btn-secondary" onClick={() => loadGroup(lookupCode)}>
              Open
            </button>
          </div>
        </div>
      </div>

      <div className="card" style={{ padding: 22 }}>
        {!groupData ? (
          <div style={{ textAlign: 'center', padding: '44px 16px', color: 'var(--ink-muted)' }}>
            Create a group order or enter a 6-character code to collaborate.
          </div>
        ) : (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: '1.1rem' }}>{groupData.group.title}</div>
                <div style={{ fontSize: '0.82rem', color: 'var(--ink-muted)' }}>
                  {groupData.group.restaurant_name} · {groupData.group.city} · Code <span className="mono">{code}</span>
                </div>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  navigator.clipboard.writeText(shareUrl).catch(() => {});
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1800);
                }}
              >
                {copied ? <Check size={13} /> : <Copy size={13} />} {copied ? 'Link copied' : 'Copy link'}
              </button>
            </div>

            <form onSubmit={handleAddFriendItem} style={{ marginTop: 16, padding: 14, background: 'var(--bg-subtle)', borderRadius: 12, display: 'grid', gap: 10 }}>
              <div style={{ fontSize: '0.78rem', fontWeight: 700, textTransform: 'uppercase', color: 'var(--ink-secondary)' }}>
                Add friend&apos;s pick
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <input className="field-input" value={friendName} onChange={(e) => setFriendName(e.target.value)} placeholder="Friend's name" required />
                <select className="field-select" value={friendDiet} onChange={(e) => setFriendDiet(e.target.value)}>
                  <option value="veg">Veg</option>
                  <option value="jain">Jain</option>
                  <option value="eggetarian">Eggetarian</option>
                  <option value="nonveg">Non-veg</option>
                </select>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <select className="field-select" style={{ flex: 1 }} value={selectedDish} onChange={(e) => setSelectedDish(e.target.value)}>
                  {groupData.menu.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} (₹{d.price}, {d.veg_type}{d.jain_friendly ? ', Jain' : ''})
                    </option>
                  ))}
                </select>
                <button type="submit" className="btn btn-primary btn-sm">
                  <Plus size={14} /> Add
                </button>
              </div>
            </form>

            <div style={{ marginTop: 16 }}>
              {groupData.items.length === 0 ? (
                <div style={{ color: 'var(--ink-muted)', fontSize: '0.85rem', padding: '16px 0' }}>No items added yet.</div>
              ) : (
                groupData.items.map((item) => (
                  <div key={item.id} className="cart-item">
                    <div>
                      <span style={{ fontWeight: 700 }}>{item.dish_name}</span>
                      <div style={{ fontSize: '0.76rem', color: 'var(--ink-muted)' }}>
                        Added by <strong>{item.participant_name}</strong> · qty {item.quantity}
                      </div>
                    </div>
                    <span className="mono" style={{ fontWeight: 600 }}>₹{item.line_total}</span>
                  </div>
                ))
              )}
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 16 }}>
              <div>
                <div style={{ fontSize: '0.75rem', color: 'var(--ink-muted)' }}>Group subtotal</div>
                <div className="mono" style={{ fontWeight: 700, fontSize: '1.15rem' }}>₹{groupData.total}</div>
              </div>
              <button type="button" className="btn btn-safe" disabled={groupData.items.length === 0} onClick={handleImport}>
                <ShoppingBag size={15} /> Import safe items to cart
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
