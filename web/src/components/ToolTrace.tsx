import { useState } from 'react';
import { ChevronDown, ChevronRight, ShieldAlert, ShieldCheck, Terminal } from 'lucide-react';
import type { ToolTraceEntry } from '../types';

interface ToolTraceProps {
  entries: ToolTraceEntry[];
  defaultOpen?: boolean;
}

export function ToolTrace({ entries, defaultOpen = false }: ToolTraceProps) {
  const [open, setOpen] = useState(defaultOpen);
  if (!entries.length) return null;

  const hasGuardrail = entries.some((e) => e.is_error || e.sanitized);
  const totalMs = entries.reduce((s, e) => s + e.duration_ms, 0);

  return (
    <div className="tool-trace-wrap">
      <button type="button" className="tool-trace-toggle" onClick={() => setOpen((o) => !o)}>
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        <Terminal size={12} />
        <span>
          {entries.length} MCP tool call{entries.length > 1 ? 's' : ''}
        </span>
        <span className="mono" style={{ color: 'var(--ink-muted)' }}>{totalMs}ms</span>
        {hasGuardrail && (
          <span className="badge badge-warn" style={{ padding: '0px 6px', fontSize: '0.66rem' }}>
            <ShieldAlert size={10} /> guardrail
          </span>
        )}
      </button>

      {open && (
        <div className="tool-trace-list">
          {entries.map((entry) => (
            <div key={entry.id} className="tool-step">
              <div className="tool-step-head">
                <span className="tool-name">{entry.tool}()</span>
                <span className="tool-summary">{entry.result_summary}</span>
                {entry.sanitized && (
                  <span className="badge badge-safe" style={{ fontSize: '0.64rem', padding: '1px 6px' }}>
                    <ShieldCheck size={10} /> injection stripped
                  </span>
                )}
                {entry.is_error && (
                  <span className="badge badge-danger" style={{ fontSize: '0.64rem', padding: '1px 6px' }}>
                    {entry.guardrail_code || 'BLOCKED'}
                  </span>
                )}
                <span className="tool-ms">{entry.duration_ms}ms</span>
              </div>
              {Object.keys(entry.args || {}).length > 0 && (
                <div className="tool-args">args: {JSON.stringify(entry.args)}</div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
