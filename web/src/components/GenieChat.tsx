import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { ChatMessage, OrderPreview, Preferences, ToolTraceEntry, User } from '../types';
import { ToolTrace } from './ToolTrace';

interface GenieChatProps {
  user: User;
  preferences: Preferences | null;
  messages: ChatMessage[];
  streaming: boolean;
  liveTools: ToolTraceEntry[];
  agentMeta: { provider: string; model: string } | null;
  onSend: (text: string) => void;
  onNewChat: () => void;
  onConfirmPreview: (preview: OrderPreview, highValueAck: boolean) => void;
  onViewOrder: (orderId: string) => void;
}

function renderFormattedText(text: string) {
  // Safe lightweight bold + inline code renderer (no dangerouslySetInnerHTML!)
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return <code key={i}>{part.slice(1, -1)}</code>;
    }
    return <span key={i}>{part}</span>;
  });
}

export function GenieChat({
  user,
  preferences,
  messages,
  streaming,
  liveTools,
  agentMeta,
  onSend,
  onNewChat,
  onConfirmPreview,
  onViewOrder,
}: GenieChatProps) {
  const [input, setInput] = useState('');
  const [voiceOut, setVoiceOut] = useState(false);
  const [recording, setRecording] = useState(false);
  const [highValueAckMap, setHighValueAckMap] = useState<Record<string, boolean>>({});
  const recognitionRef = useRef<any>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const lastSpokenRef = useRef<string>('');

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, liveTools, streaming]);

  // Voice output (Web Speech Synthesis bonus)
  useEffect(() => {
    if (!voiceOut || streaming || !messages.length) return;
    const last = messages[messages.length - 1];
    if (last.role === 'assistant' && last.id !== lastSpokenRef.current && 'speechSynthesis' in window) {
      lastSpokenRef.current = last.id;
      window.speechSynthesis.cancel();
      const plain = last.content.replace(/[*`#]/g, '').slice(0, 320);
      const utter = new SpeechSynthesisUtterance(plain);
      utter.lang = 'en-IN';
      window.speechSynthesis.speak(utter);
    }
  }, [messages, streaming, voiceOut]);

  const toggleVoiceInput = () => {
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      alert('Speech recognition is not supported in this browser. Try Chrome or Edge.');
      return;
    }
    if (recording) {
      recognitionRef.current?.stop();
      setRecording(false);
      return;
    }
    const rec = new SpeechRec();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (event: any) => {
      const transcript = event.results?.[0]?.[0]?.transcript;
      if (transcript) {
        setInput(transcript);
        onSend(transcript);
      }
      setRecording(false);
    };
    rec.onerror = () => setRecording(false);
    rec.onend = () => setRecording(false);
    recognitionRef.current = rec;
    setRecording(true);
    rec.start();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || streaming) return;
    setInput('');
    onSend(trimmed);
  };

  return (
    <section className="card chat-panel" aria-label="Genie ordering chat">
      <header className="chat-header">
        <div className="chat-title-group">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <h1>Genie</h1>
            <h2>What would you like to eat?</h2>
            <span className="badge badge-safe" style={{ fontSize: '0.68rem' }}>
              <ShieldCheck size={11} /> MCP Live
            </span>
            {agentMeta && (
              <span className="badge badge-neutral mono" style={{ fontSize: '0.66rem' }}>
                {agentMeta.provider}
              </span>
            )}
          </div>
          {preferences && (
            <div className="chat-weather-line">
              {preferences.city_weather.emoji} {preferences.time_greeting}, {user.name.split(' ')[0]} · {preferences.city_weather.note}
            </div>
          )}
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            className={`btn btn-sm ${voiceOut ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => {
              setVoiceOut((v) => !v);
              if (voiceOut && 'speechSynthesis' in window) window.speechSynthesis.cancel();
            }}
            title="Toggle voice replies"
          >
            {voiceOut ? <Volume2 size={14} /> : <VolumeX size={14} />}
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onNewChat} title="New chat">
            <RotateCcw size={13} /> New
          </button>
        </div>
      </header>

      <div className="chat-messages">
        {messages.length === 0 ? (
          <div className="chat-empty">
            <h2>What sounds good tonight?</h2>
            <p>
              Order in English or Hinglish. Genie calls Twiggy&apos;s MCP tools directly — keeping every bite{' '}
              <strong>{user.diet}</strong>
              {user.allergens.length ? (
                <>
                  {' '}
                  and free from <strong>{user.allergens.join(', ')}</strong>
                </>
              ) : null}
              .
            </p>

            {preferences?.usual_order && (
              <div className="usual-card">
                <div>
                  <div style={{ fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', color: 'var(--accent)' }}>
                    <Sparkles size={11} style={{ verticalAlign: 'middle' }} /> Preference memory · Your usual
                  </div>
                  <div style={{ fontWeight: 700, fontSize: '0.92rem', marginTop: 2 }}>
                    {preferences.usual_order.items[0]?.name} from {preferences.usual_order.restaurant_name}
                  </div>
                  <div style={{ fontSize: '0.76rem', color: 'var(--ink-secondary)' }}>
                    Ordered {preferences.usual_order.order_count} time{preferences.usual_order.order_count > 1 ? 's' : ''} before
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => onSend(`Order my usual from ${preferences.usual_order!.restaurant_name}`)}
                >
                  Reorder
                </button>
              </div>
            )}

            <div className="prompt-chips">
              {(preferences?.suggested_prompts || [
                'order something spicy under 300 that arrives in 30 minutes',
                'make it two',
                'something nice',
              ]).map((prompt) => (
                <button key={prompt} type="button" className="prompt-chip" onClick={() => onSend(prompt)}>
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            if (msg.role === 'event' && msg.statusEvent) {
              return (
                <div key={msg.id} className="live-event-banner">
                  <Sparkles size={15} />
                  <span style={{ flex: 1 }}>
                    Order <span className="mono">{msg.statusEvent.order_id}</span> · <strong>{msg.statusEvent.status}</strong> — {msg.statusEvent.note}
                  </span>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => onViewOrder(msg.statusEvent!.order_id)}>
                    Track
                  </button>
                </div>
              );
            }

            return (
              <div key={msg.id} className={`msg-row ${msg.role}`}>
                {msg.tool_trace && msg.tool_trace.length > 0 && <ToolTrace entries={msg.tool_trace} />}
                <div className="msg-bubble">{renderFormattedText(msg.content)}</div>

                {msg.preview && (
                  <div className="preview-card">
                    <div className="preview-card-head">
                      <span className="preview-card-title">Order Preview · {msg.preview.cart.restaurant?.name}</span>
                      <span className="badge badge-neutral mono">{msg.preview.confirmation_id}</span>
                    </div>
                    <div className="preview-lines">
                      {msg.preview.cart.items.map((item) => (
                        <div key={item.dish_id} className="preview-line">
                          <span>
                            {item.quantity}× {item.name}
                          </span>
                          <span className="mono">₹{item.line_total}</span>
                        </div>
                      ))}
                      <div className="preview-line" style={{ color: 'var(--ink-muted)', fontSize: '0.8rem' }}>
                        <span>Delivery + GST (5%)</span>
                        <span className="mono">₹{msg.preview.cart.delivery_fee + msg.preview.cart.tax}</span>
                      </div>
                      <div className="preview-line" style={{ fontWeight: 700 }}>
                        <span>Total · ETA ~{msg.preview.cart.eta_minutes} min</span>
                        <span className="mono">₹{msg.preview.cart.total}</span>
                      </div>
                    </div>

                    {msg.preview.requires_high_value_confirmation && (
                      <div className="preview-warning" style={{ display: 'flex', gap: 7, alignItems: 'flex-start' }}>
                        <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 2 }} />
                        <span>High-value order (&gt;₹2,000). Confirm twice before placing.</span>
                      </div>
                    )}

                    <div className="preview-actions">
                      <button
                        type="button"
                        className={
                          msg.preview.requires_high_value_confirmation && highValueAckMap[msg.preview.confirmation_id]
                            ? 'btn btn-danger btn-sm'
                            : 'btn btn-safe btn-sm'
                        }
                        onClick={() => {
                          const cid = msg.preview!.confirmation_id;
                          if (msg.preview!.requires_high_value_confirmation && !highValueAckMap[cid]) {
                            setHighValueAckMap((m) => ({ ...m, [cid]: true }));
                            return;
                          }
                          onConfirmPreview(msg.preview!, Boolean(highValueAckMap[cid]));
                        }}
                      >
                        {msg.preview.requires_high_value_confirmation
                          ? highValueAckMap[msg.preview.confirmation_id]
                            ? 'Confirm AGAIN & Place Order'
                            : 'Step 1/2: Confirm High-Value Order'
                          : 'Yes, Place Order'}
                      </button>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => onSend('no')}>
                        Not yet
                      </button>
                    </div>
                  </div>
                )}

                {msg.order && (
                  <div className="preview-card" style={{ borderColor: 'var(--safe-border)', background: 'var(--safe-soft)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div>
                        <div style={{ fontWeight: 700, color: 'var(--safe)' }}>Order {msg.order.id} · {msg.order.status}</div>
                        <div style={{ fontSize: '0.8rem', color: 'var(--ink-secondary)' }}>
                          {msg.order.restaurant_name} · ₹{msg.order.total} · ETA ~{msg.order.eta_minutes}m
                        </div>
                      </div>
                      <button type="button" className="btn btn-safe btn-sm" onClick={() => onViewOrder(msg.order!.id)}>
                        Live Tracker
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}

        {streaming && liveTools.length > 0 && (
          <div className="msg-row assistant">
            <ToolTrace entries={liveTools} defaultOpen />
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      <form className="chat-composer" onSubmit={handleSubmit}>
        <button
          type="button"
          className={`btn btn-secondary btn-icon mic-btn ${recording ? 'recording' : ''}`}
          onClick={toggleVoiceInput}
          title={recording ? 'Stop listening' : 'Voice order (English / Hinglish)'}
          aria-label="Voice order"
        >
          {recording ? <MicOff size={18} /> : <Mic size={18} />}
        </button>
        <input
          id="chat-input"
          className="chat-input"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder='Try: "spicy veg under 300 in 30 mins" or "do kar do"'
          disabled={streaming}
        />
        <button id="chat-send-btn" type="submit" className="btn btn-primary" disabled={streaming || !input.trim()}>
          <Send size={15} /> {streaming ? 'Thinking…' : 'Send'}
        </button>
      </form>
    </section>
  );
}
