import React, { useState, useEffect, useCallback } from 'react';
import {
  Radar,
  Scale,
  ScanEye,
  Layers,
  GitBranch,
  Swords,
  FileText,
  PanelLeftClose,
  PanelLeftOpen,
  Menu,
  X,
  Moon,
  Sun,
  Languages,
  Search,
  ShieldCheck,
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

const NAV_ORDER: Array<{ id: WorkspaceId; icon: LucideIcon }> = [
  { id: 'mission', icon: Radar },
  { id: 'clearing', icon: Scale },
  { id: 'vision', icon: ScanEye },
  { id: 'studio', icon: Layers },
  { id: 'merkle', icon: GitBranch },
  { id: 'lab', icon: Swords },
  { id: 'audit', icon: FileText },
];

export function App() {
  if (typeof window !== 'undefined' && window.location.pathname === '/embed') {
    return <EmbedApp />;
  }

  return <WorkbenchShell />;
}

function WorkbenchShell() {
  const [workspace, setWorkspace] = useState<WorkspaceId>('clearing');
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
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const selectWorkspace = (id: WorkspaceId) => {
    setWorkspace(id);
    setMobileOpen(false);
  };

  const renderNavItems = (isCollapsed: boolean) => (
    <div className="space-y-1 px-2 py-3">
      {NAV_ORDER.map(({ id, icon: Icon }) => {
        const active = workspace === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => selectWorkspace(id)}
            title={t.nav[id].label}
            className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-xs font-medium transition-colors border ${
              active
                ? 'bg-elevated text-fg border-border-strong'
                : 'bg-transparent text-fg-muted border-transparent hover:bg-elevated/60 hover:text-fg'
            }`}
          >
            <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-pass' : 'text-fg-dim'}`} strokeWidth={1.5} />
            {!isCollapsed ? (
              <span className="truncate text-start">{t.nav[id].label}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="min-h-screen bg-bg text-fg flex">
      {/* Desktop Collapsible Left Rail */}
      <aside
        className={`no-print hidden lg:flex flex-col border-e border-border bg-surface shrink-0 transition-[width] duration-150 ${
          collapsed ? 'w-[60px]' : 'w-[252px]'
        }`}
      >
        <div className="h-14 px-3 border-b border-border flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <SentinelLogo className="w-6 h-6 shrink-0" />
            {!collapsed ? (
              <div className="min-w-0">
                <div className="text-xs font-semibold tracking-tight text-fg truncate">{t.appName}</div>
                <div className="text-[10px] font-mono text-fg-dim truncate">v2.0.0 · PINT-AE 1.0.5</div>
              </div>
            ) : null}
          </div>
          {!collapsed ? (
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              className="p-1 rounded hover:bg-elevated text-fg-dim hover:text-fg"
              aria-label="Collapse sidebar"
            >
              <PanelLeftClose className="w-4 h-4" strokeWidth={1.5} />
            </button>
          ) : null}
        </div>

        {collapsed ? (
          <div className="flex justify-center pt-2">
            <button
              type="button"
              onClick={() => setCollapsed(false)}
              className="p-1.5 rounded hover:bg-elevated text-fg-dim hover:text-fg"
              aria-label="Expand sidebar"
            >
              <PanelLeftOpen className="w-4 h-4" strokeWidth={1.5} />
            </button>
          </div>
        ) : null}

        <nav className="flex-1 overflow-y-auto" aria-label="Primary workspaces">
          {renderNavItems(collapsed)}
        </nav>

        {!collapsed ? (
          <div className="p-3 border-t border-border space-y-1.5">
            <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase text-pass">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
              <span>Fail-Closed C &lt; 0.88</span>
            </div>
            <p className="text-[10px] text-fg-dim leading-snug">{t.disclaimerShort}</p>
          </div>
        ) : null}
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileOpen ? (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex bg-black/65">
          <div className="w-72 max-w-[85vw] bg-surface border-e border-border flex flex-col h-full">
            <div className="h-14 px-3 border-b border-border flex items-center justify-between">
              <div className="flex items-center gap-2">
                <SentinelLogo className="w-6 h-6" />
                <span className="text-xs font-semibold text-fg">{t.appName}</span>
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
            <nav className="flex-1 overflow-y-auto">{renderNavItems(false)}</nav>
          </div>
          <div className="flex-1" onClick={() => setMobileOpen(false)} />
        </div>
      ) : null}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Header Bar */}
        <header className="no-print app-header h-14 px-4 border-b border-border bg-surface/95 backdrop-blur flex items-center justify-between gap-3 sticky top-0 z-30">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-1.5 rounded-md border border-border bg-elevated text-fg-muted hover:text-fg"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" strokeWidth={1.5} />
            </button>
            <div className="min-w-0">
              <h1 className="text-sm font-semibold tracking-tight text-fg truncate">
                {t.nav[workspace].label}
              </h1>
              <p className="hidden sm:block text-[11px] text-fg-dim truncate">
                {t.nav[workspace].desc}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="hidden md:inline-flex items-center gap-2 px-2.5 py-1 rounded-md bg-bg border border-border hover:border-border-strong text-[11px] text-fg-muted transition-colors"
            >
              <Search className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>{t.commandHint}</span>
              <kbd className="ltr-pin px-1.5 py-0.5 text-[10px] font-mono rounded bg-elevated border border-border text-fg-dim">
                Ctrl+K
              </kbd>
            </button>

            <button
              type="button"
              onClick={() => setLocale((l) => (l === 'en' ? 'ar' : 'en'))}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-elevated border border-border hover:border-border-strong text-[11px] font-mono text-fg transition-colors"
              title="Toggle English / Arabic RTL"
            >
              <Languages className="w-3.5 h-3.5 text-fg-muted" strokeWidth={1.5} />
              <span>{locale === 'en' ? 'AR' : 'EN'}</span>
            </button>

            <button
              type="button"
              onClick={() => setTheme((th) => (th === 'dark' ? 'light' : 'dark'))}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-elevated border border-border hover:border-border-strong text-[11px] text-fg transition-colors"
              title="Toggle theme"
              aria-label="Toggle theme"
            >
              {theme === 'dark' ? (
                <Sun className="w-3.5 h-3.5 text-hold" strokeWidth={1.5} />
              ) : (
                <Moon className="w-3.5 h-3.5 text-info" strokeWidth={1.5} />
              )}
              <span className="hidden xl:inline">{theme === 'dark' ? t.themeLight : t.themeDark}</span>
            </button>

            <HealthPill
              health={health}
              onRefresh={pingHealth}
              onlineLabel={t.online}
              offlineLabel={t.offline}
            />
          </div>
        </header>

        {/* Print Header */}
        <div className="print-only px-6 pt-4 pb-2 border-b border-border">
          <div className="flex justify-between items-center">
            <div>
              <h1 className="text-base font-bold text-fg">Sentinel Gateway — Forensic Evidence Packet</h1>
              <p className="text-[11px] text-fg-muted">{t.notLegalAdvice}</p>
            </div>
            <div className="ltr-pin text-[10px] font-mono text-fg-dim">
              Generated {new Date().toISOString()}
            </div>
          </div>
        </div>

        {/* Workspace Viewport */}
        <main className="print-full flex-1 p-4 md:p-5 max-w-[1600px] w-full mx-auto">
          {workspace === 'mission' ? <AgentMissionControl locale={locale} /> : null}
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
        <footer className="app-footer border-t border-border bg-surface px-4 py-2.5 text-[11px] text-fg-dim">
          <div className="max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-2">
            <span>{t.disclaimerBanner}</span>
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
