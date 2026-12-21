import React, { useState, useEffect, useCallback } from 'react';
import {
  Radar,
  Scale,
  ScanEye,
  Layers,
  GitBranch,
  ShieldCheck,
  FileText,
  PanelLeftClose,
  PanelLeftOpen,
  Menu,
  X,
  Moon,
  Sun,
  Search,
  type LucideIcon,
} from 'lucide-react';
import { apiRequest } from './lib/api';
import { I18N, type Locale, type WorkspaceId } from './lib/i18n';
import { SentinelLogo } from './components/Icons';
import { HealthPill, type HealthState } from './components/HealthPill';
import { CommandPalette } from './components/CommandPalette';
import { EmbedApp } from './components/EmbedApp';
import { AgentMissionControl } from './workspaces/AgentMissionControl';
import { ClearingDesk } from './workspaces/ClearingDesk';
import { VisionExtractor } from './workspaces/VisionExtractor';
import { BatchAndPolicyStudio } from './workspaces/BatchAndPolicyStudio';
import { MerkleVerifier } from './workspaces/MerkleVerifier';
import { HitlArenaProtocolLab } from './workspaces/HitlArenaProtocolLab';
import { AuditSlaDocs } from './workspaces/AuditSlaDocs';

interface NavItem {
  id: WorkspaceId;
  icon: LucideIcon;
  shortcut: string;
}

const NAV_GROUPS: Array<{ groupKey: 'clearing' | 'assurance' | 'platform'; items: NavItem[] }> = [
  {
    groupKey: 'clearing',
    items: [
      { id: 'mission', icon: Radar, shortcut: '1' },
      { id: 'clearing', icon: Scale, shortcut: '2' },
      { id: 'vision', icon: ScanEye, shortcut: '3' },
      { id: 'studio', icon: Layers, shortcut: '4' },
    ],
  },
  {
    groupKey: 'assurance',
    items: [
      { id: 'merkle', icon: GitBranch, shortcut: '5' },
      { id: 'lab', icon: ShieldCheck, shortcut: '6' },
    ],
  },
  {
    groupKey: 'platform',
    items: [{ id: 'audit', icon: FileText, shortcut: '7' }],
  },
];

const SHORTCUT_MAP: Record<string, WorkspaceId> = {
  '1': 'mission',
  '2': 'clearing',
  '3': 'vision',
  '4': 'studio',
  '5': 'merkle',
  '6': 'lab',
  '7': 'audit',
};

export function App() {
  if (typeof window !== 'undefined' && window.location.pathname === '/embed') {
    return <EmbedApp />;
  }

  return <WorkbenchShell />;
}

function WorkbenchShell() {
  // Autonomous Agent is the hero default workspace on /
  const [workspace, setWorkspace] = useState<WorkspaceId>('mission');
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [locale, setLocale] = useState<Locale>('en');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [latestRun, setLatestRun] = useState<{
    runId: string;
    leafPayload?: unknown;
    proof?: unknown;
    checkpoint?: unknown;
    packId?: string;
  } | null>(null);
  const [health, setHealth] = useState<HealthState>({
    status: 'loading',
    meta: null,
  });

  const t = I18N[locale];

  const pingHealth = useCallback(async () => {
    setHealth((h) => ({ ...h, status: 'loading' }));
    const res = await apiRequest<{ status?: string; spec?: string; engine?: string; timestamp?: string }>('/health');
    if (res.meta.ok && res.data?.status === 'ok') {
      setHealth({
        status: 'ok',
        spec: res.data.spec,
        engine: res.data.engine,
        timestamp: res.data.timestamp,
        meta: res.meta,
      });
    } else if (res.meta.status > 0) {
      setHealth({
        status: 'degraded',
        meta: res.meta,
        error: res.error || `HTTP ${res.meta.status}`,
      });
    } else {
      setHealth({
        status: 'offline',
        meta: res.meta,
        error: res.error || 'Gateway unreachable',
      });
    }
  }, []);

  useEffect(() => {
    void pingHealth();
  }, [pingHealth]);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
  }, [theme]);

  useEffect(() => {
    const root = document.documentElement;
    root.dir = locale === 'ar' ? 'rtl' : 'ltr';
    root.lang = locale;
  }, [locale]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }
      if (e.key === 'Escape') {
        setPaletteOpen(false);
        setMobileOpen(false);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }
      const next = SHORTCUT_MAP[e.key];
      if (next) {
        setWorkspace(next);
        setMobileOpen(false);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const selectWorkspace = (id: WorkspaceId) => {
    setWorkspace(id);
    setMobileOpen(false);
  };

  const renderNavGroups = (isCollapsed: boolean) => (
    <div className="py-4 space-y-5">
      {NAV_GROUPS.map((group) => (
        <div key={group.groupKey} className="space-y-1">
          {!isCollapsed ? (
            <div className="px-4 pb-1 text-[11px] font-medium uppercase tracking-[0.06em] text-fg-dim">
              {t.groups[group.groupKey]}
            </div>
          ) : null}
          <div className="space-y-0.5 px-2">
            {group.items.map(({ id, icon: Icon, shortcut }) => {
              const active = workspace === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => selectWorkspace(id)}
                  title={t.nav[id].label}
                  aria-current={active ? 'page' : undefined}
                  className={`ease-sentinel relative w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-[13px] font-medium transition-colors ${
                    active
                      ? 'bg-elevated text-fg'
                      : 'bg-transparent text-fg-muted hover:bg-elevated/55 hover:text-fg'
                  }`}
                >
                  {active ? (
                    <span
                      aria-hidden="true"
                      className="absolute start-0 top-1.5 bottom-1.5 w-[2px] rounded-full bg-pass"
                    />
                  ) : null}
                  <Icon
                    className={`w-4 h-4 shrink-0 ${active ? 'text-pass' : 'text-fg-dim'}`}
                    strokeWidth={1.6}
                  />
                  {!isCollapsed ? (
                    <>
                      <span className="text-start flex-1 leading-tight">{t.nav[id].label}</span>
                      <span className="ltr-pin font-mono text-[10px] text-fg-dim/80">{shortcut}</span>
                    </>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );

  return (
    <div className="min-h-screen executive-canvas text-fg flex overflow-x-hidden">
      {/* Desktop Left Rail (244px) */}
      <aside
        className={`no-print hidden lg:flex flex-col border-e border-border bg-surface shrink-0 transition-[width] duration-200 ${
          collapsed ? 'w-[64px]' : 'w-[252px]'
        }`}
      >
        <div className="h-14 px-3 border-b border-border flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-2 min-w-0">
            <SentinelLogo className="w-5 h-5 shrink-0 text-fg" />
            {!collapsed ? (
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-[13px] font-semibold tracking-[-0.02em] text-fg whitespace-nowrap">
                  {t.appName}
                </span>
                <span className="ltr-pin px-1.5 py-0.5 rounded bg-elevated text-[10px] font-mono text-fg-dim shrink-0">
                  v2.1
                </span>
              </div>
            ) : null}
          </div>
          {!collapsed ? (
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              className="ease-sentinel p-1 rounded hover:bg-elevated text-fg-dim hover:text-fg"
              aria-label="Collapse sidebar"
            >
              <PanelLeftClose className="w-4 h-4" strokeWidth={1.5} />
            </button>
          ) : null}
        </div>

        {collapsed ? (
          <div className="flex justify-center pt-2.5">
            <button
              type="button"
              onClick={() => setCollapsed(false)}
              className="ease-sentinel p-1.5 rounded hover:bg-elevated text-fg-dim hover:text-fg"
              aria-label="Expand sidebar"
            >
              <PanelLeftOpen className="w-4 h-4" strokeWidth={1.5} />
            </button>
          </div>
        ) : null}

        <nav className="flex-1 overflow-y-auto" aria-label="Primary workspaces">
          {renderNavGroups(collapsed)}
        </nav>

        {!collapsed ? (
          <div className="p-4 border-t border-border space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-pass">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" strokeWidth={1.6} />
              <span>Guardrail · C ≥ 0.88</span>
            </div>
            <p className="text-[11px] text-fg-dim leading-snug">{t.disclaimerShort}</p>
          </div>
        ) : null}
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileOpen ? (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex bg-black/65 backdrop-blur-[2px]">
          <div className="w-[272px] max-w-[85vw] bg-surface border-e border-border flex flex-col h-full shadow-popover">
            <div className="h-14 px-4 border-b border-border flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <SentinelLogo className="w-5 h-5 text-fg" />
                <span className="text-[13px] font-semibold tracking-[-0.02em] text-fg">
                  {t.appName}
                </span>
                <span className="ltr-pin px-1.5 py-0.5 rounded bg-elevated text-[10px] font-mono text-fg-dim">
                  v2.1
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="p-1.5 rounded hover:bg-elevated text-fg-muted"
                aria-label="Close navigation"
              >
                <X className="w-4 h-4" strokeWidth={1.5} />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto" aria-label="Mobile workspaces">
              {renderNavGroups(false)}
            </nav>
            <div className="p-4 border-t border-border text-[11px] text-fg-dim leading-snug">
              {t.disclaimerShort}
            </div>
          </div>
          <div className="flex-1" onClick={() => setMobileOpen(false)} />
        </div>
      ) : null}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar (56px, flex-wrap safe on mobile) */}
        <header className="no-print app-header min-h-[56px] px-4 md:px-6 py-2 border-b border-border bg-bg/85 backdrop-blur-md flex flex-wrap items-center justify-between gap-2 sticky top-0 z-30">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-1.5 rounded-md bg-elevated text-fg-muted hover:text-fg"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" strokeWidth={1.5} />
            </button>
            <div className="min-w-0">
              <h1 className="text-[15px] font-semibold tracking-[-0.025em] text-fg leading-tight truncate">
                {t.nav[workspace].label}
              </h1>
              <p className="hidden sm:block text-[11px] text-fg-dim truncate">
                {t.nav[workspace].desc}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <HealthPill
              health={health}
              onRefresh={pingHealth}
              onlineLabel={t.online}
              offlineLabel={t.offline}
            />

            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="ease-sentinel hidden md:inline-flex items-center gap-2 px-2.5 py-1.5 rounded-md bg-elevated/80 hover:bg-subtle text-[11px] text-fg-muted hover:text-fg transition-colors"
            >
              <Search className="w-3.5 h-3.5 text-fg-dim" strokeWidth={1.5} />
              <span>{t.commandHint}</span>
              <kbd className="ltr-pin px-1.5 py-0.5 text-[10px] font-mono rounded bg-bg/80 text-fg-dim">
                ⌘K
              </kbd>
            </button>

            <div
              className="inline-flex items-center p-0.5 rounded-md bg-elevated"
              role="group"
              aria-label="Language switch"
            >
              <button
                type="button"
                onClick={() => setLocale('en')}
                className={`ease-sentinel px-2 py-1 rounded text-[11px] font-mono font-medium transition-colors ${
                  locale === 'en' ? 'bg-surface text-fg shadow-card' : 'text-fg-dim hover:text-fg'
                }`}
              >
                EN
              </button>
              <button
                type="button"
                onClick={() => setLocale('ar')}
                className={`ease-sentinel px-2 py-1 rounded text-[11px] font-mono font-medium transition-colors ${
                  locale === 'ar' ? 'bg-surface text-fg shadow-card' : 'text-fg-dim hover:text-fg'
                }`}
              >
                AR
              </button>
            </div>

            <button
              type="button"
              onClick={() => setTheme((th) => (th === 'dark' ? 'light' : 'dark'))}
              className="ease-sentinel p-1.5 rounded-md bg-elevated hover:bg-subtle text-fg-muted hover:text-fg transition-colors"
              title={theme === 'dark' ? 'Switch to Editorial Slate Light' : 'Switch to Obsidian Executive Dark'}
              aria-label="Toggle theme"
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4" strokeWidth={1.5} />
              ) : (
                <Moon className="w-4 h-4" strokeWidth={1.5} />
              )}
            </button>
          </div>
        </header>

        {/* Print Header */}
        <div className="print-only px-6 pt-4 pb-3 border-b border-border">
          <div className="flex justify-between items-center gap-4">
            <div>
              <h1 className="text-base font-semibold text-fg">Sentinel Gateway — Forensic Evidence Packet</h1>
              <p className="text-[11px] text-fg-muted mt-0.5">{t.disclaimerBanner}</p>
            </div>
            <div className="ltr-pin text-[10px] font-mono text-fg-dim whitespace-nowrap">
              {new Date().toISOString()}
            </div>
          </div>
        </div>

        {/* Workspace Viewport */}
        <main className="print-full flex-1 px-4 py-5 md:px-6 md:py-6 max-w-[1480px] w-full mx-auto min-w-0">
          {workspace === 'mission' ? (
            <AgentMissionControl
              locale={locale}
              onNavigate={selectWorkspace}
              onRunCreated={setLatestRun}
            />
          ) : null}
          {workspace === 'clearing' ? (
            <ClearingDesk locale={locale} onRunCreated={setLatestRun} />
          ) : null}
          {workspace === 'vision' ? <VisionExtractor locale={locale} /> : null}
          {workspace === 'studio' ? (
            <BatchAndPolicyStudio latestRunId={latestRun?.runId} />
          ) : null}
          {workspace === 'merkle' ? <MerkleVerifier latestProof={latestRun} /> : null}
          {workspace === 'lab' ? <HitlArenaProtocolLab locale={locale} /> : null}
          {workspace === 'audit' ? <AuditSlaDocs /> : null}
        </main>

        {/* Persistent Honest Positioning Footer */}
        <footer className="app-footer border-t border-border bg-surface/60 px-4 md:px-6 py-3 text-[11px] text-fg-dim">
          <div className="max-w-[1480px] mx-auto flex flex-wrap items-center justify-between gap-2">
            <span className="leading-snug">{t.disclaimerBanner}</span>
            <span className="ltr-pin font-mono text-[10px] text-fg-dim whitespace-nowrap">
              MCP 2026-07-28 · A2A v1.0 · RFC 6962
            </span>
          </div>
        </footer>
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        locale={locale}
        theme={theme}
        onSelectWorkspace={selectWorkspace}
        onToggleTheme={() => setTheme((th) => (th === 'dark' ? 'light' : 'dark'))}
        onToggleLocale={() => setLocale((l) => (l === 'en' ? 'ar' : 'en'))}
        onPingHealth={pingHealth}
      />
    </div>
  );
}
