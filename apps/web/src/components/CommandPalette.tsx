import React, { useState, useEffect, useRef } from 'react';
import { Search, Moon, Sun, Languages, Activity, ArrowRight } from 'lucide-react';
import { I18N, type Locale, type WorkspaceId } from '../lib/i18n';

interface PaletteItem {
  id: string;
  group: string;
  label: string;
  desc: string;
  icon: React.ReactNode;
  action: () => void;
}

export function CommandPalette({
  open,
  onClose,
  locale,
  theme,
  onSelectWorkspace,
  onToggleTheme,
  onToggleLocale,
  onPingHealth,
}: {
  open: boolean;
  onClose: () => void;
  locale: Locale;
  theme: 'dark' | 'light';
  onSelectWorkspace: (id: WorkspaceId) => void;
  onToggleTheme: () => void;
  onToggleLocale: () => void;
  onPingHealth: () => void;
}) {
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const t = I18N[locale];

  const workspaces: WorkspaceId[] = ['mission', 'clearing', 'vision', 'studio', 'merkle', 'lab', 'audit'];

  const items: PaletteItem[] = [
    ...workspaces.map((ws) => ({
      id: `ws-${ws}`,
      group: 'Workspaces',
      label: t.nav[ws].label,
      desc: t.nav[ws].desc,
      icon: <ArrowRight className="w-3.5 h-3.5 text-fg-muted" strokeWidth={1.5} />,
      action: () => {
        onSelectWorkspace(ws);
        onClose();
      },
    })),
    {
      id: 'act-theme',
      group: 'Actions',
      label: theme === 'dark' ? 'Switch to Editorial Slate Light' : 'Switch to Obsidian Carbon Dark',
      desc: 'Toggle dual institutional theme tokens',
      icon: theme === 'dark' ? <Sun className="w-3.5 h-3.5 text-hold" strokeWidth={1.5} /> : <Moon className="w-3.5 h-3.5 text-info" strokeWidth={1.5} />,
      action: () => {
        onToggleTheme();
        onClose();
      },
    },
    {
      id: 'act-locale',
      group: 'Actions',
      label: locale === 'en' ? 'Switch Language to Arabic (RTL)' : 'Switch Language to English (LTR)',
      desc: 'Flips dir attribute while pinning XML/JSON/hashes LTR',
      icon: <Languages className="w-3.5 h-3.5 text-info" strokeWidth={1.5} />,
      action: () => {
        onToggleLocale();
        onClose();
      },
    },
    {
      id: 'act-health',
      group: 'Actions',
      label: 'Ping GET /health',
      desc: 'Refresh gateway status and Server-Timing waterfall',
      icon: <Activity className="w-3.5 h-3.5 text-pass" strokeWidth={1.5} />,
      action: () => {
        onPingHealth();
        onClose();
      },
    },
  ];

  const filtered = items.filter((item) => {
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return item.label.toLowerCase().includes(q) || item.desc.toLowerCase().includes(q) || item.group.toLowerCase().includes(q);
  });

  useEffect(() => {
    if (open) {
      setQuery('');
      setCursor(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  useEffect(() => {
    setCursor(0);
  }, [query]);

  if (!open) return null;

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setCursor((c) => Math.min(filtered.length - 1, c + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setCursor((c) => Math.max(0, c - 1));
    } else if (e.key === 'Enter' && filtered[cursor]) {
      e.preventDefault();
      filtered[cursor].action();
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4 bg-black/65 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-surface border border-border-strong rounded-xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
        role="dialog"
        aria-modal="true"
        aria-label="Command Palette"
      >
        <div className="flex items-center gap-3 px-4 py-3 border-b border-border">
          <Search className="w-4 h-4 text-fg-dim shrink-0" strokeWidth={1.5} />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to workspace, toggle theme, switch EN/AR, or ping /health..."
            className="flex-1 bg-transparent text-sm text-fg placeholder:text-fg-dim focus:outline-none"
          />
          <kbd className="ltr-pin px-1.5 py-0.5 text-[10px] font-mono rounded bg-elevated border border-border text-fg-dim">
            ESC
          </kbd>
        </div>

        <div className="max-h-80 overflow-auto p-2 space-y-1">
          {filtered.length === 0 ? (
            <div className="py-8 text-center text-xs text-fg-dim">No matching commands.</div>
          ) : (
            filtered.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => setCursor(idx)}
                onClick={item.action}
                className={`w-full text-start px-3 py-2 rounded-md flex items-center gap-3 transition-colors ${
                  idx === cursor ? 'bg-elevated text-fg' : 'text-fg-muted hover:bg-elevated/60'
                }`}
              >
                <span className="shrink-0">{item.icon}</span>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-fg truncate">{item.label}</div>
                  <div className="text-[11px] text-fg-dim truncate">{item.desc}</div>
                </div>
                <span className="text-[10px] font-mono uppercase text-fg-dim shrink-0">{item.group}</span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
