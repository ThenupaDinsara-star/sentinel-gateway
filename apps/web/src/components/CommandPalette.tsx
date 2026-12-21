import React, { useState, useEffect, useRef } from 'react';
import { Search, Moon, Sun, Languages, Activity, ArrowRight } from 'lucide-react';
import { I18N, type Locale, type WorkspaceId } from '../lib/i18n';

interface PaletteItem {
  id: string;
  group: string;
  label: string;
  desc: string;
  shortcut?: string;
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

  const workspaceEntries: Array<{ id: WorkspaceId; group: string; key: string }> = [
    { id: 'mission', group: t.groups.clearing, key: '1' },
    { id: 'clearing', group: t.groups.clearing, key: '2' },
    { id: 'vision', group: t.groups.clearing, key: '3' },
    { id: 'studio', group: t.groups.clearing, key: '4' },
    { id: 'merkle', group: t.groups.assurance, key: '5' },
    { id: 'lab', group: t.groups.assurance, key: '6' },
    { id: 'audit', group: t.groups.platform, key: '7' },
  ];

  const items: PaletteItem[] = [
    ...workspaceEntries.map((entry) => ({
      id: `ws-${entry.id}`,
      group: entry.group,
      label: t.nav[entry.id].label,
      desc: t.nav[entry.id].desc,
      shortcut: entry.key,
      icon: <ArrowRight className="w-3.5 h-3.5 text-fg-dim" strokeWidth={1.5} />,
      action: () => {
        onSelectWorkspace(entry.id);
        onClose();
      },
    })),
    {
      id: 'act-theme',
      group: 'Preferences',
      label: theme === 'dark' ? 'Switch to Editorial Slate Light' : 'Switch to Obsidian Executive Dark',
      desc: 'Toggle dual institutional theme tokens',
      icon:
        theme === 'dark' ? (
          <Sun className="w-3.5 h-3.5 text-hold" strokeWidth={1.5} />
        ) : (
          <Moon className="w-3.5 h-3.5 text-info" strokeWidth={1.5} />
        ),
      action: () => {
        onToggleTheme();
        onClose();
      },
    },
    {
      id: 'act-locale',
      group: 'Preferences',
      label: locale === 'en' ? 'Switch Language to Arabic (RTL)' : 'Switch Language to English (LTR)',
      desc: 'Mirrors layout direction while pinning code, hashes, and XML left-to-right',
      icon: <Languages className="w-3.5 h-3.5 text-info" strokeWidth={1.5} />,
      action: () => {
        onToggleLocale();
        onClose();
      },
    },
    {
      id: 'act-health',
      group: 'Preferences',
      label: 'Refresh Edge Clearinghouse status',
      desc: 'Checks live gateway telemetry and Server-Timing stages',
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
    return (
      item.label.toLowerCase().includes(q) ||
      item.desc.toLowerCase().includes(q) ||
      item.group.toLowerCase().includes(q)
    );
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
      className="no-print fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4 bg-black/65 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-surface border border-border-strong rounded-xl shadow-popover overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
        role="dialog"
        aria-modal="true"
        aria-label="Command Palette"
      >
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-border">
          <Search className="w-4 h-4 text-fg-dim shrink-0" strokeWidth={1.5} />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to workspace, switch theme, or toggle EN / AR..."
            className="flex-1 bg-transparent text-sm text-fg placeholder:text-fg-dim focus:outline-none"
          />
          <kbd className="ltr-pin px-1.5 py-0.5 text-[10px] font-mono rounded bg-elevated text-fg-dim">
            Esc
          </kbd>
        </div>

        <div className="max-h-80 overflow-auto p-2 space-y-0.5">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-xs text-fg-dim">No matching commands.</div>
          ) : (
            filtered.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => setCursor(idx)}
                onClick={item.action}
                className={`ease-sentinel w-full text-start px-3 py-2.5 rounded-md flex items-center gap-3 transition-colors ${
                  idx === cursor ? 'bg-elevated text-fg' : 'text-fg-muted hover:bg-elevated/50'
                }`}
              >
                <span className="shrink-0">{item.icon}</span>
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium text-fg">{item.label}</div>
                  <div className="text-[11px] text-fg-dim truncate">{item.desc}</div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-[10px] text-fg-dim">{item.group}</span>
                  {item.shortcut ? (
                    <kbd className="ltr-pin px-1.5 py-0.5 text-[10px] font-mono rounded bg-subtle text-fg-muted">
                      {item.shortcut}
                    </kbd>
                  ) : null}
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
