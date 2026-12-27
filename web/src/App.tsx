import { useCallback, useEffect, useRef, useState } from 'react';
import {
  LogOut,
  MessageSquare,
  Package,
  Store,
  Terminal,
  User as UserIcon,
  Users,
  UtensilsCrossed,
} from 'lucide-react';
import { api, getToken, setToken, streamChat } from './api';
import { AuthScreen } from './components/AuthModal';
import { CartPanel } from './components/CartPanel';
import { GenieChat } from './components/GenieChat';
import { GroupOrderView } from './components/GroupOrderView';
import { McpConnectModal } from './components/McpConnectModal';
import { OrderTracker } from './components/OrderTracker';
import { ProfileView } from './components/ProfileView';
import { RestaurantBrowser } from './components/RestaurantBrowser';
import type {
  CartSummary,
  ChatMessage,
  DishView,
  OrderPreview,
  OrderView,
  Preferences,
  ToolTraceEntry,
  User,
} from './types';

type Tab = 'chat' | 'browse' | 'orders' | 'group' | 'profile';

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [preferences, setPreferences] = useState<Preferences | null>(null);
  const [booting, setBooting] = useState(true);
  const [tab, setTab] = useState<Tab>('chat');

  const [cart, setCart] = useState<CartSummary | null>(null);
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [orders, setOrders] = useState<OrderView[]>([]);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [liveTools, setLiveTools] = useState<ToolTraceEntry[]>([]);
  const [agentMeta, setAgentMeta] = useState<{ provider: string; model: string } | null>(null);

  const [showMcpModal, setShowMcpModal] = useState(false);
  const [mcpMeta, setMcpMeta] = useState<{ mcp_url: string; mcp_tools: string[] }>({
    mcp_url: `${window.location.origin}/mcp`,
    mcp_tools: [],
  });

  const [groupCodeFromUrl, setGroupCodeFromUrl] = useState<string | undefined>(() => {
    const p = new URLSearchParams(window.location.search).get('group');
    return p ? p.toUpperCase() : undefined;
  });

  const [toast, setToast] = useState<{ msg: string; kind: 'info' | 'success' | 'error' } | null>(null);
  const toastTimer = useRef<number | null>(null);

  const showToast = useCallback((msg: string, kind: 'info' | 'success' | 'error' = 'info') => {
    setToast({ msg, kind });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 4000);
  }, []);

  const refreshData = useCallback(async () => {
    try {
      const [c, o, me] = await Promise.all([api.getCart(), api.listOrders(), api.me()]);
      setCart(c);
      setOrders(o.orders);
      setUser(me.user);
      setPreferences(me.preferences);
    } catch {
      // handled silently
    }
  }, []);

  useEffect(() => {
    api
      .meta()
      .then((m) => {
        setMcpMeta({ mcp_url: m.mcp_url, mcp_tools: m.mcp_tools });
        setAgentMeta({ provider: m.agent_provider, model: m.agent_model });
      })
      .catch(() => {});

    const tok = getToken();
    if (!tok) {
      setBooting(false);
      return;
    }
    api
      .me()
      .then(async (res) => {
        setUser(res.user);
        setPreferences(res.preferences);
        const [c, o] = await Promise.all([api.getCart(), api.listOrders()]);
        setCart(c);
        setOrders(o.orders);
        if (groupCodeFromUrl) setTab('group');
      })
      .catch(() => {
        setToken(null);
      })
      .finally(() => setBooting(false));
  }, []);

  // G3: Live order tracking pushed into chat & Orders tab via SSE!
  useEffect(() => {
    if (!user) return;
    const tok = getToken();
    if (!tok) return;
    const es = new EventSource(`/api/orders/events/stream?token=${encodeURIComponent(tok)}`);

    es.addEventListener('order_update', (ev: MessageEvent) => {
      try {
        const data = JSON.parse(ev.data);
        api.listOrders().then((o) => setOrders(o.orders)).catch(() => {});
        setMessages((prev) => [
          ...prev,
          {
            id: `evt_${Date.now()}_${Math.random()}`,
            role: 'event',
            content: `${data.order_id} is now ${data.status}`,
            statusEvent: {
              order_id: data.order_id,
              status: data.status,
              note: data.note,
              restaurant_name: data.restaurant_name,
              eta_minutes: data.eta_minutes,
            },
          },
        ]);
      } catch {
        // ignore
      }
    });

    return () => es.close();
  }, [user?.id]);

  const handleAuth = async (authedUser: User) => {
    setUser(authedUser);
    await refreshData();
    if (groupCodeFromUrl) setTab('group');
  };

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    setToken(null);
    setUser(null);
    setCart(null);
    setPreview(null);
    setMessages([]);
    setSessionId(null);
    setOrders([]);
  };

  const handleSendChat = async (text: string) => {
    if (streaming) return;
    const userMsg: ChatMessage = { id: `u_${Date.now()}`, role: 'user', content: text };
    const assistantId = `a_${Date.now()}`;
    setMessages((prev) => [...prev, userMsg, { id: assistantId, role: 'assistant', content: '' }]);
    setStreaming(true);
    setLiveTools([]);

    let accText = '';
    const collectedTools: ToolTraceEntry[] = [];

    await streamChat(text, sessionId, {
      onSession: (id) => setSessionId(id),
      onMeta: (m) => setAgentMeta(m),
      onToolEnd: (entry) => {
        collectedTools.push(entry);
        setLiveTools([...collectedTools]);
      },
      onDelta: (chunk) => {
        accText += chunk;
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantId ? { ...m, content: accText } : m))
        );
      },
      onCartUpdate: (c) => setCart(c),
      onPreview: (p) => setPreview(p),
      onOrderPlaced: (ord) => {
        setPreview(null);
        setCart(null);
        setOrders((prev) => [ord, ...prev.filter((o) => o.id !== ord.id)]);
      },
      onDone: (payload) => {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  content: payload.reply || accText,
                  tool_trace: payload.tool_trace || collectedTools,
                  preview: payload.preview || null,
                  order: payload.order || null,
                }
              : m
          )
        );
        setLiveTools([]);
        setStreaming(false);
        refreshData();
      },
      onError: (msg) => {
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantId ? { ...m, content: `Error: ${msg}` } : m))
        );
        setLiveTools([]);
        setStreaming(false);
      },
    });
  };

  const handleAddToCart = async (dish: DishView) => {
    try {
      const updated = await api.addToCart(dish.id, 1, false);
      setCart(updated);
      setPreview(null);
      showToast(`Added ${dish.name} to cart`, 'success');
    } catch (err: any) {
      if (err?.code === 'DIFFERENT_RESTAURANT') {
        if (window.confirm(`${err.message}\n\nReplace your existing cart?`)) {
          const updated = await api.addToCart(dish.id, 1, true);
          setCart(updated);
          setPreview(null);
          showToast(`Started new cart with ${dish.name}`, 'success');
        }
        return;
      }
      showToast(err instanceof Error ? err.message : 'Blocked by guardrail', 'error');
    }
  };

  const handleUpdateQty = async (dishId: string, qty: number) => {
    try {
      const updated = await api.updateCartItem(dishId, qty);
      setCart(updated);
      setPreview(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update cart', 'error');
    }
  };

  const handleClearCart = async () => {
    const updated = await api.clearCart();
    setCart(updated);
    setPreview(null);
  };

  const handlePreviewOrder = async () => {
    try {
      const p = await api.previewOrder();
      setPreview(p);
      setCart(p.cart);
      return p;
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not preview order', 'error');
      return null;
    }
  };

  const handlePlaceOrder = async (confirmationId: string, highValueAck: boolean) => {
    try {
      const ord = await api.placeOrder(confirmationId, highValueAck);
      setPreview(null);
      setCart(null);
      setOrders((prev) => [ord, ...prev.filter((o) => o.id !== ord.id)]);
      showToast(`Order ${ord.id} placed! Tracking live.`, 'success');
      setTab('orders');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Order blocked', 'error');
    }
  };

  const handleCancelOrder = async (orderId: string) => {
    try {
      const ord = await api.cancelOrder(orderId);
      setOrders((prev) => prev.map((o) => (o.id === ord.id ? ord : o)));
      showToast(`Order ${orderId} cancelled`, 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Cannot cancel order', 'error');
    }
  };

  const handleAdvanceOrder = async (orderId: string) => {
    try {
      const ord = await api.advanceOrder(orderId);
      setOrders((prev) => prev.map((o) => (o.id === ord.id ? ord : o)));
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not advance order', 'error');
    }
  };

  const handleReorder = async (order: OrderView) => {
    try {
      await api.clearCart();
      for (const item of order.items) {
        await api.addToCart(item.dish_id, item.quantity, true);
      }
      await refreshData();
      setPreview(null);
      setTab('chat');
      showToast(`Loaded ${order.restaurant_name} items into cart`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Reorder blocked by safety rules', 'error');
    }
  };

  const handleCreateGroupFromBrowse = async (restaurantId: string) => {
    try {
      const res = await api.createGroup(restaurantId);
      setGroupCodeFromUrl(res.code);
      setTab('group');
      showToast(`Group order ${res.code} created!`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not create group order', 'error');
    }
  };

  if (booting) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ink-muted)' }}>
        Loading Twiggy Genie…
      </div>
    );
  }

  if (!user) {
    return <AuthScreen onAuth={handleAuth} />;
  }

  const activeOrderCount = orders.filter((o) => !['DELIVERED', 'CANCELLED'].includes(o.status)).length;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand" onClick={() => setTab('chat')}>
            <div className="brand-mark">
              <UtensilsCrossed size={18} />
            </div>
            <div>
              <div className="brand-name">Twiggy</div>
              <div className="brand-sub">Genie · MCP</div>
            </div>
          </div>

          <nav className="nav-tabs" aria-label="Primary navigation">
            <button type="button" id="nav-chat" className={`nav-tab ${tab === 'chat' ? 'active' : ''}`} onClick={() => setTab('chat')}>
              <MessageSquare size={15} /> Genie Chat
            </button>
            <button type="button" id="nav-browse" className={`nav-tab ${tab === 'browse' ? 'active' : ''}`} onClick={() => setTab('browse')}>
              <Store size={15} /> Browse
            </button>
            <button type="button" id="nav-orders" className={`nav-tab ${tab === 'orders' ? 'active' : ''}`} onClick={() => setTab('orders')}>
              <Package size={15} /> Orders
              {activeOrderCount > 0 && <span className="nav-badge">{activeOrderCount}</span>}
            </button>
            <button type="button" id="nav-group" className={`nav-tab ${tab === 'group' ? 'active' : ''}`} onClick={() => setTab('group')}>
              <Users size={15} /> Group
            </button>
            <button type="button" id="nav-profile" className={`nav-tab ${tab === 'profile' ? 'active' : ''}`} onClick={() => setTab('profile')}>
              <UserIcon size={15} /> Profile
            </button>
          </nav>

          <div className="topbar-right">
            <button type="button" className="profile-chip" onClick={() => setTab('profile')} title="Edit safety profile">
              <span className={`diet-dot ${user.diet}`} />
              <span>{user.city}</span>
              <span style={{ color: 'var(--border-strong)' }}>|</span>
              <span style={{ textTransform: 'capitalize' }}>{user.diet}</span>
              {user.allergens.length > 0 && (
                <span className="badge badge-danger" style={{ padding: '1px 6px', fontSize: '0.68rem' }}>
                  No {user.allergens.join(', ').replace(/_/g, ' ')}
                </span>
              )}
            </button>

            <button type="button" id="mcp-connect-btn" className="btn btn-secondary btn-sm" onClick={() => setShowMcpModal(true)}>
              <Terminal size={14} /> MCP
            </button>

            <button type="button" className="btn btn-ghost btn-icon" onClick={handleLogout} title="Sign out" aria-label="Sign out">
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </header>

      <main className="main-container">
        {tab === 'chat' && (
          <div className="workspace-grid">
            <GenieChat
              user={user}
              preferences={preferences}
              messages={messages}
              streaming={streaming}
              liveTools={liveTools}
              agentMeta={agentMeta}
              onSend={handleSendChat}
              onNewChat={() => {
                setMessages([]);
                setSessionId(null);
              }}
              onConfirmPreview={(p, ack) => handlePlaceOrder(p.confirmation_id, ack)}
              onViewOrder={() => setTab('orders')}
            />
            <CartPanel
              cart={cart}
              preview={preview}
              onUpdateQty={handleUpdateQty}
              onClear={handleClearCart}
              onPreview={handlePreviewOrder}
              onPlaceOrder={handlePlaceOrder}
            />
          </div>
        )}

        {tab === 'browse' && (
          <div className="workspace-grid">
            <RestaurantBrowser
              user={user}
              onAddToCart={handleAddToCart}
              onCreateGroup={handleCreateGroupFromBrowse}
            />
            <CartPanel
              cart={cart}
              preview={preview}
              onUpdateQty={handleUpdateQty}
              onClear={handleClearCart}
              onPreview={handlePreviewOrder}
              onPlaceOrder={handlePlaceOrder}
            />
          </div>
        )}

        {tab === 'orders' && (
          <OrderTracker
            orders={orders}
            onCancel={handleCancelOrder}
            onAdvance={handleAdvanceOrder}
            onReorder={handleReorder}
          />
        )}

        {tab === 'group' && (
          <GroupOrderView
            user={user}
            initialCode={groupCodeFromUrl}
            onImportComplete={async () => {
              await refreshData();
              setPreview(null);
            }}
            onToast={showToast}
          />
        )}

        {tab === 'profile' && (
          <ProfileView
            user={user}
            preferences={preferences}
            onUpdated={(u, prefs) => {
              setUser(u);
              setPreferences(prefs);
              refreshData();
            }}
            onToast={showToast}
          />
        )}
      </main>

      {showMcpModal && (
        <McpConnectModal
          user={user}
          mcpUrl={mcpMeta.mcp_url}
          tools={mcpMeta.mcp_tools}
          onClose={() => setShowMcpModal(false)}
        />
      )}

      {toast && <div className={`toast ${toast.kind}`}>{toast.msg}</div>}
    </div>
  );
}
