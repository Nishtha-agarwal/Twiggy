import { useState } from 'react';
import { Save, ShieldCheck } from 'lucide-react';
import { api } from '../api';
import type { DietType, Preferences, User } from '../types';

const ALLERGEN_OPTIONS = ['peanut', 'tree_nut', 'dairy', 'egg', 'gluten', 'shellfish', 'soy'];
const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];

interface ProfileViewProps {
  user: User;
  preferences: Preferences | null;
  onUpdated: (user: User, prefs: Preferences) => void;
  onToast: (msg: string, kind?: 'info' | 'success' | 'error') => void;
}

export function ProfileView({ user, preferences, onUpdated, onToast }: ProfileViewProps) {
  const [name, setName] = useState(user.name);
  const [city, setCity] = useState(user.city);
  const [address, setAddress] = useState(user.address);
  const [diet, setDiet] = useState<DietType>(user.diet);
  const [allergens, setAllergens] = useState<string[]>(user.allergens);
  const [budget, setBudget] = useState(user.budget);
  const [saving, setSaving] = useState(false);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.updateProfile({ name, city, address, diet, allergens, budget });
      onUpdated(res.user, res.preferences);
      onToast('Safety profile updated — MCP guardrails now enforce these rules immediately.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save profile', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ maxWidth: 680, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 18 }}>
      <form className="card" style={{ padding: 24 }} onSubmit={handleSave}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
          <ShieldCheck size={20} color="var(--safe)" />
          <h1 style={{ fontFamily: 'var(--font-display)', fontSize: '1.4rem', margin: 0 }}>Profile &amp; Safety Guardrails</h1>
        </div>
        <p style={{ color: 'var(--ink-secondary)', fontSize: '0.86rem', marginTop: 0, marginBottom: 18 }}>
          Every rule below is enforced in server-side code on both the Commerce API and the <span className="mono">/mcp</span> endpoint.
        </p>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <div className="form-field">
            <label>Name</label>
            <input className="field-input" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="form-field">
            <label>City</label>
            <select className="field-select" value={city} onChange={(e) => setCity(e.target.value)}>
              {CITIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="form-field">
          <label>Saved Delivery Address (protected from prompt injection)</label>
          <input className="field-input" value={address} onChange={(e) => setAddress(e.target.value)} />
        </div>

        <div className="form-field">
          <label>Dietary restriction</label>
          <div className="chip-row">
            {(['veg', 'jain', 'eggetarian', 'nonveg'] as const).map((d) => (
              <button key={d} type="button" className={`toggle-chip ${diet === d ? 'selected' : ''}`} onClick={() => setDiet(d)}>
                {d === 'eggetarian' ? 'Eggetarian' : d === 'nonveg' ? 'Non-veg' : d.charAt(0).toUpperCase() + d.slice(1)}
              </button>
            ))}
          </div>
        </div>

        <div className="form-field">
          <label>Blocked allergens (strictly rejected by add_to_cart &amp; place_order)</label>
          <div className="chip-row">
            {ALLERGEN_OPTIONS.map((a) => (
              <button key={a} type="button" className={`toggle-chip allergen ${allergens.includes(a) ? 'selected' : ''}`} onClick={() => toggleAllergen(a)}>
                {a.replace('_', ' ')}
              </button>
            ))}
          </div>
        </div>

        <div className="form-field">
          <label>Default budget (₹{budget})</label>
          <input type="range" min={150} max={2500} step={50} value={budget} onChange={(e) => setBudget(Number(e.target.value))} style={{ accentColor: 'var(--accent)' }} />
          <div style={{ fontSize: '0.76rem', color: 'var(--ink-muted)' }}>
            Orders above ₹2,000 always trigger a mandatory second confirmation regardless of budget.
          </div>
        </div>

        <button type="submit" className="btn btn-primary" disabled={saving}>
          <Save size={15} /> {saving ? 'Saving…' : 'Save safety profile'}
        </button>
      </form>

      {preferences?.top_restaurants && preferences.top_restaurants.length > 0 && (
        <div className="card" style={{ padding: 20 }}>
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.1rem', margin: '0 0 10px' }}>Order Preferences Memory</h2>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {preferences.top_restaurants.map((r) => (
              <div key={r.restaurant_id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.88rem' }}>
                <span><strong>{r.restaurant_name}</strong> ({r.restaurant_id})</span>
                <span className="badge badge-neutral">{r.count} order{r.count > 1 ? 's' : ''}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
