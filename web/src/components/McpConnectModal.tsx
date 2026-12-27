import { useState } from 'react';
import { Check, Copy, KeyRound, X } from 'lucide-react';
import { api, getToken } from '../api';
import type { User } from '../types';

interface McpConnectModalProps {
  user: User;
  mcpUrl: string;
  tools: string[];
  onClose: () => void;
}

export function McpConnectModal({ user, mcpUrl, tools, onClose }: McpConnectModalProps) {
  const [token, setToken] = useState(getToken() || '<YOUR_BEARER_TOKEN>');
  const [copied, setCopied] = useState<string | null>(null);
  const [minting, setMinting] = useState(false);

  const claudeConfig = JSON.stringify(
    {
      mcpServers: {
        twiggy: {
          url: mcpUrl,
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
      },
    },
    null,
    2
  );

  const inspectorCmd = `npx @modelcontextprotocol/inspector --cli ${mcpUrl} --header "Authorization: Bearer ${token}"`;

  const copyText = (label: string, text: string) => {
    navigator.clipboard.writeText(text).catch(() => {});
    setCopied(label);
    setTimeout(() => setCopied(null), 1800);
  };

  const mintFreshEvalToken = async () => {
    setMinting(true);
    try {
      const res = await api.createEvalToken({
        diet: user.diet,
        allergens: user.allergens,
        city: user.city,
        budget: user.budget,
      });
      setToken(res.token);
    } finally {
      setMinting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <div>
            <h2 style={{ fontFamily: 'var(--font-display)', margin: 0, fontSize: '1.3rem' }}>Connect via MCP</h2>
            <div style={{ fontSize: '0.8rem', color: 'var(--ink-muted)' }}>
              Streamable HTTP endpoint · Per-user Bearer auth
            </div>
          </div>
          <button type="button" className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14, flexWrap: 'wrap' }}>
          <span className="badge badge-accent mono">{mcpUrl}</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={mintFreshEvalToken} disabled={minting}>
            <KeyRound size={13} /> {minting ? 'Creating…' : 'Mint fresh eval token'}
          </button>
        </div>

        <div className="form-field">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <label>Claude Desktop / Cursor config</label>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => copyText('claude', claudeConfig)}>
              {copied === 'claude' ? <Check size={13} /> : <Copy size={13} />} {copied === 'claude' ? 'Copied' : 'Copy'}
            </button>
          </div>
          <div className="code-block">{claudeConfig}</div>
        </div>

        <div className="form-field">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <label>MCP Inspector command</label>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => copyText('insp', inspectorCmd)}>
              {copied === 'insp' ? <Check size={13} /> : <Copy size={13} />} {copied === 'insp' ? 'Copied' : 'Copy'}
            </button>
          </div>
          <div className="code-block">{inspectorCmd}</div>
        </div>

        <div style={{ marginTop: 14 }}>
          <div style={{ fontSize: '0.76rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.03em', color: 'var(--ink-secondary)', marginBottom: 8 }}>
            Exposed MCP Tools ({tools.length})
          </div>
          <div className="chip-row">
            {tools.map((t) => (
              <span key={t} className="badge badge-neutral mono">{t}</span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
