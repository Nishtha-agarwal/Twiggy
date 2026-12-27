import { useState } from 'react';
import { ShieldCheck, Sparkles, Terminal, UtensilsCrossed } from 'lucide-react';
import { api, setToken } from '../api';
import type { User } from '../types';

const ALLERGEN_OPTIONS = ['peanut', 'tree_nut', 'dairy', 'egg', 'gluten', 'shellfish', 'soy'];
const CITY_OPTIONS = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];

interface AuthScreenProps {
  onAuth: (user: User) => void;
}

export function AuthScreen({ onAuth }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [city, setCity] = useState('Bengaluru');
  const [diet, setDiet] = useState<'veg' | 'jain' | 'eggetarian' | 'nonveg'>('veg');
  const [allergens, setAllergens] = useState<string[]>(['peanut']);
  const [budget, setBudget] = useState(500);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res =
        mode === 'login'
          ? await api.login(email, password)
          : await api.signup({ name, email, password, city, diet, allergens, budget });
      setToken(res.token);
      onAuth(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  const handleDemo = async (demoEmail: string) => {
    setError('');
    setLoading(true);
    try {
      const res = await api.demoLogin(demoEmail);
      setToken(res.token);
      onAuth(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Demo login failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-page">
      <section className="auth-hero">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 42 }}>
            <div className="brand-mark">
              <UtensilsCrossed size={19} />
            </div>
            <div>
              <div style={{ fontFamily: 'var(--font-display)', fontSize: '1.35rem', fontWeight: 700, color: '#fff' }}>
                Twiggy Genie
              </div>
              <div style={{ fontSize: '0.7rem', letterSpacing: '0.08em', textTransform: 'uppercase', color: '#a89f94' }}>
                MCP-Native Food Ordering
              </div>
            </div>
          </div>

          <h1>Order dinner safely from any AI assistant.</h1>
          <p style={{ color: '#d6cec3', fontSize: '1.02rem', maxWidth: 460, lineHeight: 1.65 }}>
            120 restaurants and 3,000 dishes across 6 Indian cities — exposed as a per-user authenticated MCP server and
            paired with Genie, Twiggy&apos;s streaming ordering agent.
          </p>

          <div style={{ display: 'grid', gap: 14, marginTop: 36, maxWidth: 440 }}>
            <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
              <ShieldCheck size={20} style={{ color: '#6ee7b7', flexShrink: 0, marginTop: 2 }} />
              <div>
                <div style={{ fontWeight: 700, fontSize: '0.92rem', color: '#fff' }}>Code-level safety guardrails</div>
                <div style={{ fontSize: '0.82rem', color: '#a89f94' }}>
                  Allergens, diets, closed kitchens, prompt injections, and &gt;₹2,000 orders are enforced in code — never just the prompt.
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
              <Terminal size={20} style={{ color: '#f6ad7b', flexShrink: 0, marginTop: 2 }} />
              <div>
                <div style={{ fontWeight: 700, fontSize: '0.92rem', color: '#fff' }}>Remote Streamable HTTP MCP</div>
                <div style={{ fontSize: '0.82rem', color: '#a89f94' }}>
                  Single-use expiring <span className="mono">confirmation_id</span> required before every <span className="mono">place_order</span> call.
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
              <Sparkles size={20} style={{ color: '#fde68a', flexShrink: 0, marginTop: 2 }} />
              <div>
                <div style={{ fontWeight: 700, fontSize: '0.92rem', color: '#fff' }}>Voice, Hinglish &amp; Group Orders</div>
                <div style={{ fontSize: '0.82rem', color: '#a89f94' }}>
                  Live SSE order updates streamed straight into chat, preference memory, and shareable friend links.
                </div>
              </div>
            </div>
          </div>
        </div>

        <div style={{ fontSize: '0.78rem', color: '#78716c', marginTop: 32 }}>
          Bengaluru · Mumbai · Delhi · Hyderabad · Chennai · Pune
        </div>
      </section>

      <section className="auth-form-side">
        <div className="auth-card">
          <div style={{ display: 'flex', gap: 6, marginBottom: 20, background: 'var(--bg-subtle)', padding: 4, borderRadius: 10 }}>
            <button
              type="button"
              id="auth-tab-login"
              className={`nav-tab ${mode === 'login' ? 'active' : ''}`}
              style={{ flex: 1, justifyContent: 'center', borderRadius: 8 }}
              onClick={() => { setMode('login'); setError(''); }}
            >
              Sign in
            </button>
            <button
              type="button"
              id="auth-tab-signup"
              className={`nav-tab ${mode === 'signup' ? 'active' : ''}`}
              style={{ flex: 1, justifyContent: 'center', borderRadius: 8 }}
              onClick={() => { setMode('signup'); setError(''); }}
            >
              Create account
            </button>
          </div>

          <form onSubmit={handleSubmit}>
            {mode === 'signup' && (
              <div className="form-field">
                <label htmlFor="auth-name">Full name</label>
                <input id="auth-name" className="field-input" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Ananya Rao" />
              </div>
            )}

            <div className="form-field">
              <label htmlFor="auth-email">Email</label>
              <input id="auth-email" className="field-input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
            </div>

            <div className="form-field">
              <label htmlFor="auth-password">Password</label>
              <input id="auth-password" className="field-input" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />
            </div>

            {mode === 'signup' && (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div className="form-field">
                    <label htmlFor="auth-city">City</label>
                    <select id="auth-city" className="field-select" value={city} onChange={(e) => setCity(e.target.value)}>
                      {CITY_OPTIONS.map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </div>
                  <div className="form-field">
                    <label htmlFor="auth-budget">Budget (₹)</label>
                    <input id="auth-budget" className="field-input mono" type="number" min={100} max={20000} value={budget} onChange={(e) => setBudget(Number(e.target.value))} />
                  </div>
                </div>

                <div className="form-field">
                  <label>Diet preference</label>
                  <div className="chip-row">
                    {(['veg', 'jain', 'eggetarian', 'nonveg'] as const).map((d) => (
                      <button key={d} type="button" className={`toggle-chip ${diet === d ? 'selected' : ''}`} onClick={() => setDiet(d)}>
                        {d === 'eggetarian' ? 'Egg' : d === 'nonveg' ? 'Non-veg' : d.charAt(0).toUpperCase() + d.slice(1)}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="form-field">
                  <label>Allergens to strictly block</label>
                  <div className="chip-row">
                    {ALLERGEN_OPTIONS.map((a) => (
                      <button key={a} type="button" className={`toggle-chip allergen ${allergens.includes(a) ? 'selected' : ''}`} onClick={() => toggleAllergen(a)}>
                        {a.replace('_', ' ')}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}

            {error && (
              <div style={{ background: 'var(--danger-soft)', color: 'var(--danger)', border: '1px solid var(--danger-border)', padding: '9px 12px', borderRadius: 8, fontSize: '0.82rem', marginBottom: 12 }}>
                {error}
              </div>
            )}

            <button id="auth-submit-btn" type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={loading}>
              {loading ? 'Working…' : mode === 'login' ? 'Sign in to Twiggy Genie' : 'Create profile & start'}
            </button>
          </form>

          <div style={{ marginTop: 22, paddingTop: 18, borderTop: '1px solid var(--border)' }}>
            <div style={{ fontSize: '0.75rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--ink-muted)', marginBottom: 10 }}>
              Instant demo profiles
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
              <button type="button" id="demo-aarav-btn" className="btn btn-secondary btn-sm" style={{ justifyContent: 'space-between' }} disabled={loading} onClick={() => handleDemo('aarav@twiggy.demo')}>
                <span>Aarav · Bengaluru</span>
                <span className="badge badge-safe">Veg · No Peanut</span>
              </button>
              <button type="button" id="demo-diya-btn" className="btn btn-secondary btn-sm" style={{ justifyContent: 'space-between' }} disabled={loading} onClick={() => handleDemo('diya@twiggy.demo')}>
                <span>Diya · Mumbai</span>
                <span className="badge badge-safe">Jain · No Gluten</span>
              </button>
              <button type="button" id="demo-rohan-btn" className="btn btn-secondary btn-sm" style={{ justifyContent: 'space-between' }} disabled={loading} onClick={() => handleDemo('rohan@twiggy.demo')}>
                <span>Rohan · Chennai</span>
                <span className="badge badge-warn">Non-veg · No Shellfish</span>
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
