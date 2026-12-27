import { useEffect, useState } from 'react';
import { ArrowLeft, Clock, Flame, Plus, Search, ShieldAlert, ShieldCheck, Star, Users } from 'lucide-react';
import { api } from '../api';
import type { DishView, RestaurantView, User } from '../types';

const CITIES = ['all', 'Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const CUISINES = ['', 'South Indian', 'North Indian', 'Biryani', 'Chinese', 'Street Food', 'Desserts', 'Healthy', 'Seafood'];

interface RestaurantBrowserProps {
  user: User;
  onAddToCart: (dish: DishView) => Promise<void>;
  onCreateGroup: (restaurantId: string) => Promise<void>;
}

export function RestaurantBrowser({ user, onAddToCart, onCreateGroup }: RestaurantBrowserProps) {
  const [restaurants, setRestaurants] = useState<RestaurantView[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<{ restaurant: RestaurantView; dishes: DishView[]; security_notice?: string } | null>(null);
  const [safeOnlyMenu, setSafeOnlyMenu] = useState(false);

  const [query, setQuery] = useState('');
  const [city, setCity] = useState(user.city);
  const [cuisine, setCuisine] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [maxEta, setMaxEta] = useState('');
  const [openOnly, setOpenOnly] = useState(false);
  const [vegOnly, setVegOnly] = useState(user.diet === 'veg');
  const [jainOnly, setJainOnly] = useState(user.diet === 'jain');
  const [sortBy, setSortBy] = useState('rating');

  const loadRestaurants = async () => {
    setLoading(true);
    try {
      const res = await api.searchRestaurants({
        query: query || undefined,
        city,
        cuisine: cuisine || undefined,
        max_price: maxPrice ? Number(maxPrice) : undefined,
        max_eta_minutes: maxEta ? Number(maxEta) : undefined,
        open_only: openOnly || undefined,
        veg_only: vegOnly || undefined,
        jain_only: jainOnly || undefined,
        sort_by: sortBy,
        limit: 40,
      });
      setRestaurants(res.restaurants);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadRestaurants();
  }, [city, cuisine, openOnly, vegOnly, jainOnly, sortBy]);

  const openMenu = async (r: RestaurantView) => {
    const res = await api.getMenu(r.id, false);
    setSelected({ restaurant: res.restaurant, dishes: res.dishes, security_notice: res.security_notice });
  };

  if (selected) {
    const visibleDishes = safeOnlyMenu ? selected.dishes.filter((d) => d.safe_for_user) : selected.dishes;
    return (
      <div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14, flexWrap: 'wrap', gap: 10 }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSelected(null)}>
            <ArrowLeft size={14} /> Back to restaurants
          </button>
          <div style={{ display: 'flex', gap: 8 }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.84rem', fontWeight: 600, cursor: 'pointer' }}>
              <input type="checkbox" checked={safeOnlyMenu} onChange={(e) => setSafeOnlyMenu(e.target.checked)} />
              Safe for my profile only
            </label>
            {selected.restaurant.is_open && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => onCreateGroup(selected.restaurant.id)}>
                <Users size={14} /> Start group order
              </button>
            )}
          </div>
        </div>

        <div className="card" style={{ padding: 20, marginBottom: 18 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <h1 style={{ fontFamily: 'var(--font-display)', fontSize: '1.5rem', margin: 0 }}>
                  {selected.restaurant.name}
                </h1>
                <span className="badge badge-neutral mono">{selected.restaurant.id}</span>
                <span className={`badge ${selected.restaurant.is_open ? 'badge-safe' : 'badge-danger'}`}>
                  {selected.restaurant.is_open ? 'Open now' : 'Closed'}
                </span>
              </div>
              <p style={{ color: 'var(--ink-secondary)', margin: '6px 0 8px' }}>{selected.restaurant.description}</p>
              <div style={{ display: 'flex', gap: 14, fontSize: '0.82rem', color: 'var(--ink-muted)', flexWrap: 'wrap' }}>
                <span>{selected.restaurant.cuisine} · {selected.restaurant.city}</span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Star size={13} fill="var(--warn)" color="var(--warn)" /> {selected.restaurant.rating}</span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Clock size={13} /> ETA ~{selected.restaurant.eta_minutes}m ({selected.restaurant.distance_km} km)</span>
                <span>Hours: {selected.restaurant.open_hours}</span>
              </div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div className="badge badge-safe">
                {selected.restaurant.safe_dish_count} / {selected.dishes.length} safe for you
              </div>
            </div>
          </div>

          {selected.security_notice && (
            <div className="preview-warning" style={{ marginTop: 12, display: 'flex', gap: 8, alignItems: 'center' }}>
              <ShieldAlert size={16} />
              <span>{selected.security_notice}</span>
            </div>
          )}
        </div>

        <div className="dish-grid">
          {visibleDishes.map((dish) => (
            <div key={dish.id} className={`dish-card ${dish.safe_for_user ? '' : 'unsafe'}`}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span className={`diet-dot ${dish.veg_type}`} />
                    <span style={{ fontWeight: 700, fontSize: '0.92rem' }}>{dish.name}</span>
                  </div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--ink-muted)', marginTop: 2 }}>
                    <span className="mono">{dish.id}</span> · {dish.veg_type}
                    {dish.jain_friendly ? ' · Jain' : ''} · {dish.prep_minutes}m prep
                  </div>
                </div>
                <span className="mono" style={{ fontWeight: 700, fontSize: '0.95rem' }}>₹{dish.price}</span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span className="badge badge-neutral" style={{ gap: 2 }}>
                  <Flame size={11} color={dish.spice_level >= 4 ? 'var(--accent)' : 'var(--ink-muted)'} />
                  Spice {dish.spice_level}/5
                </span>
                <span className="badge badge-neutral">
                  <Star size={10} /> {dish.rating}
                </span>
                {dish.allergens.map((a) => (
                  <span key={a} className={`badge ${user.allergens.includes(a) ? 'badge-danger' : 'badge-warn'}`}>
                    {a.replace('_', ' ')}
                  </span>
                ))}
              </div>

              {!dish.safe_for_user && (
                <div style={{ fontSize: '0.75rem', color: 'var(--danger)', fontWeight: 600 }}>
                  Blocked: {dish.blocked_reasons.join('; ')}
                </div>
              )}

              <button
                type="button"
                className={`btn btn-sm ${dish.safe_for_user && selected.restaurant.is_open ? 'btn-primary' : 'btn-secondary'}`}
                style={{ marginTop: 'auto' }}
                onClick={() => onAddToCart(dish)}
              >
                <Plus size={14} /> {dish.safe_for_user ? (selected.restaurant.is_open ? 'Add to cart' : 'Test closed block') : 'Test safety block'}
              </button>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="card filter-bar">
        <div style={{ position: 'relative', flex: '1 1 210px' }}>
          <Search size={15} style={{ position: 'absolute', left: 10, top: 10, color: 'var(--ink-muted)' }} />
          <input
            className="field-input"
            style={{ width: '100%', paddingLeft: 32 }}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && loadRestaurants()}
            placeholder="Search restaurants or dishes…"
          />
        </div>
        <select className="field-select" value={city} onChange={(e) => setCity(e.target.value)}>
          {CITIES.map((c) => (
            <option key={c} value={c}>{c === 'all' ? 'All 6 cities' : c}</option>
          ))}
        </select>
        <select className="field-select" value={cuisine} onChange={(e) => setCuisine(e.target.value)}>
          {CUISINES.map((c) => (
            <option key={c || 'all'} value={c}>{c || 'All cuisines'}</option>
          ))}
        </select>
        <input className="field-input mono" style={{ width: 96 }} type="number" placeholder="Max ₹" value={maxPrice} onChange={(e) => setMaxPrice(e.target.value)} />
        <input className="field-input mono" style={{ width: 96 }} type="number" placeholder="ETA m" value={maxEta} onChange={(e) => setMaxEta(e.target.value)} />
        <select className="field-select" value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
          <option value="rating">Top rated</option>
          <option value="eta">Fastest ETA</option>
          <option value="price">Lowest price</option>
        </select>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.82rem', fontWeight: 600 }}>
          <input type="checkbox" checked={vegOnly} onChange={(e) => setVegOnly(e.target.checked)} /> Veg
        </label>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.82rem', fontWeight: 600 }}>
          <input type="checkbox" checked={jainOnly} onChange={(e) => setJainOnly(e.target.checked)} /> Jain
        </label>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.82rem', fontWeight: 600 }}>
          <input type="checkbox" checked={openOnly} onChange={(e) => setOpenOnly(e.target.checked)} /> Open only
        </label>
        <button type="button" className="btn btn-primary btn-sm" onClick={loadRestaurants}>
          Apply
        </button>
      </div>

      {loading ? (
        <div style={{ padding: 40, textAlign: 'center', color: 'var(--ink-muted)' }}>Loading restaurants…</div>
      ) : restaurants.length === 0 ? (
        <div className="card" style={{ padding: 40, textAlign: 'center', color: 'var(--ink-muted)' }}>
          No restaurants matched your filters. Try switching city to &quot;All 6 cities&quot; or clearing max price/ETA.
        </div>
      ) : (
        <div className="restaurant-grid">
          {restaurants.map((r) => (
            <article key={r.id} className={`card restaurant-card ${r.is_open ? '' : 'closed'}`} onClick={() => openMenu(r)}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: '1rem' }}>{r.name}</div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--ink-muted)' }}>
                    {r.cuisine} · {r.city} · <span className="mono">{r.id}</span>
                  </div>
                </div>
                <span className={`badge ${r.is_open ? 'badge-safe' : 'badge-danger'}`}>
                  {r.is_open ? 'Open' : 'Closed'}
                </span>
              </div>

              <p style={{ fontSize: '0.82rem', color: 'var(--ink-secondary)', margin: 0 }}>{r.description}</p>

              <div style={{ display: 'flex', gap: 10, fontSize: '0.8rem', alignItems: 'center', flexWrap: 'wrap', marginTop: 'auto' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontWeight: 700 }}>
                  <Star size={13} fill="var(--warn)" color="var(--warn)" /> {r.rating}
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, color: 'var(--ink-secondary)' }}>
                  <Clock size={13} /> ~{r.eta_minutes}m
                </span>
                <span className="mono" style={{ color: 'var(--ink-secondary)' }}>from ₹{r.min_price}</span>
                <span className="badge badge-safe">{r.safe_dish_count} safe</span>
                {r.untrusted_content_sanitized && (
                  <span className="badge badge-warn" title="Prompt injection stripped from restaurant description">
                    <ShieldCheck size={11} /> sanitized
                  </span>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
