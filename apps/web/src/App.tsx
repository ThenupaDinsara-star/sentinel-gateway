import React, { useState, useEffect, useLayoutEffect, useCallback, useRef, Suspense, lazy } from 'react';
import {
  Radar,
  Scale,
  ScanEye,
  Layers,
  GitBranch,
  ShieldCheck,
  FileText,
  Play,
  PanelLeftClose,
  PanelLeftOpen,
  Menu,
  X,
  Moon,
  Sun,
  Search,
  type LucideIcon,
} from 'lucide-react';
import { APP_VERSION } from './config/version';
import { useHealth } from './lib/health';
import { safeStorage, STORAGE_KEYS } from './lib/storage';
import { DICTIONARY, I18N, Ltr, type Locale, type WorkspaceId } from './i18n/index';
import { SentinelLogo } from './components/Icons';
import { HealthPill } from './components/HealthPill';
import { CommandPalette } from './components/CommandPalette';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Skeleton } from './components/ui';
// Tab 1 eager-loaded for fast initial paint & minimal entry chunk
import { AgentMissionControl } from './workspaces/AgentMissionControl';

// Tabs 2–7 and /embed code-split via React.lazy
const ClearingDesk = lazy(() =>
  import('./workspaces/ClearingDesk').then((m) => ({ default: m.ClearingDesk }))
);
const VisionExtractor = lazy(() =>
  import('./workspaces/VisionExtractor').then((m) => ({ default: m.VisionExtractor }))
);
const BatchAndPolicyStudio = lazy(() =>
  import('./workspaces/BatchAndPolicyStudio').then((m) => ({ default: m.BatchAndPolicyStudio }))
);
const MerkleVerifier = lazy(() =>
  import('./workspaces/MerkleVerifier').then((m) => ({ default: m.MerkleVerifier }))
);
const HitlArenaProtocolLab = lazy(() =>
  import('./workspaces/HitlArenaProtocolLab').then((m) => ({ default: m.HitlArenaProtocolLab }))
);
const AuditSlaDocs = lazy(() =>
  import('./workspaces/AuditSlaDocs').then((m) => ({ default: m.AuditSlaDocs }))
);
const EmbedApp = lazy(() =>
  import('./components/EmbedApp').then((m) => ({ default: m.EmbedApp }))
);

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

function readInitialTheme(): 'dark' | 'light' {
  const saved = safeStorage.getItem(STORAGE_KEYS.theme);
  return saved === 'light' || saved === 'dark' ? saved : 'dark';
}

function readInitialLocale(): Locale {
  const saved = safeStorage.getItem(STORAGE_KEYS.locale);
  return saved === 'ar' || saved === 'en' ? saved : 'en';
}

function WorkspaceSkeleton({ label }: { label: string }) {
  return (
    <div
      role="status"
      aria-label={label}
      className="p-5 space-y-4 min-h-[420px] max-w-[1480px] mx-auto w-full"
    >
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 space-y-3">
          <Skeleton className="h-64 w-full" />
        </div>
        <div className="lg:col-span-7 space-y-3">
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      </div>
    </div>
  );
}

export function App() {
  if (typeof window !== 'undefined' && window.location.pathname === '/embed') {
    return (
      <Suspense fallback={<div className="min-h-screen bg-bg" />}>
        <EmbedApp />
      </Suspense>
    );
  }

  return <WorkbenchShell />;
}

function WorkbenchShell() {
  const [workspace, setWorkspace] = useState<WorkspaceId>('mission');
  const [collapsed, setCollapsed] = useState(true);
  const [railHovered, setRailHovered] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>(readInitialTheme);
  const [locale, setLocale] = useState<Locale>(readInitialLocale);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [latestRun, setLatestRun] = useState<{
    runId: string;
    leafPayload?: unknown;
    proof?: unknown;
    checkpoint?: unknown;
    packId?: string;
  } | null>(null);
  const { health, pingHealth } = useHealth();
  const runAuditRef = useRef<(() => void) | null>(null);
  const [auditRunning, setAuditRunning] = useState(false);

  const t = I18N[locale];
  const dict = DICTIONARY[locale];

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.classList.toggle('dark', theme === 'dark');
    safeStorage.setItem(STORAGE_KEYS.theme, theme);
  }, [theme]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dir = locale === 'ar' ? 'rtl' : 'ltr';
    root.lang = locale;
    safeStorage.setItem(STORAGE_KEYS.locale, locale);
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
      const tag = target?.tagName?.toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }
      if (target?.closest?.('[role="dialog"]')) return;
      const next = SHORTCUT_MAP[e.key];
      if (next) {
        setWorkspace(next);
        setMobileOpen(false);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const selectWorkspace = useCallback((id: WorkspaceId) => {
    setWorkspace(id);
    setMobileOpen(false);
  }, []);

  const isTerminalView = workspace === 'mission';
  const railExpanded = !collapsed || railHovered;

  const renderNavGroups = (isCollapsed: boolean) => (
    <div className="py-3 space-y-4">
      {NAV_GROUPS.map((group) => (
        <div key={group.groupKey} className="space-y-0.5">
          {!isCollapsed ? (
            <div className="px-3 pb-1 text-[11px] font-medium uppercase tracking-[0.06em] text-fg-dim">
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
                  className={`ease-sentinel relative w-full flex items-center gap-2 rounded-md text-[12.5px] font-medium transition-colors ${
                    isCollapsed ? 'justify-center px-0 py-2' : 'px-2 py-1.5'
                  } ${
                    active
                      ? 'bg-subtle text-fg'
                      : 'bg-transparent text-fg-muted hover:bg-subtle/60 hover:text-fg'
                  }`}
                >
                  {active ? (
                    <span
                      aria-hidden="true"
                      className="absolute start-0 top-1.5 bottom-1.5 w-[2px] rounded-full bg-pass"
                    />
                  ) : null}
                  <Icon
                    className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-pass-ink' : 'text-fg-dim'}`}
                    strokeWidth={1.6}
                  />
                  {!isCollapsed ? (
                    <>
                      <span className="text-start flex-1 leading-tight truncate">
                        {t.nav[id].label}
                      </span>
                      <Ltr className="font-mono text-[10px] text-fg-dim">{shortcut}</Ltr>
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
    <div className="relative min-h-screen overflow-x-hidden lg:h-[100dvh] lg:overflow-hidden bg-bg text-fg flex">
      {/* Desktop icon dock expands over the workspace instead of squeezing it. */}
      <aside
        onMouseEnter={() => collapsed && setRailHovered(true)}
        onMouseLeave={() => setRailHovered(false)}
        className={`no-print hidden lg:flex flex-col border-e border-border bg-surface shadow-popover transition-[width] duration-150 absolute start-0 top-0 bottom-0 z-40 ${
          railExpanded ? 'w-[244px]' : 'w-16'
        }`}
      >
        <div className="h-[52px] px-2 border-b border-border flex items-center justify-between gap-1.5 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <SentinelLogo className="w-4 h-4 shrink-0 text-fg" />
            {railExpanded ? (
              <div className="flex items-center gap-1.5 min-w-0">
                <span translate="no" className="notranslate text-[13px] font-semibold tracking-[-0.02em] text-fg whitespace-nowrap">
                  Sentinel Gateway
                </span>
                <Ltr className="px-1.5 py-0.5 rounded-sm bg-elevated text-[10px] font-mono text-fg-dim shrink-0 leading-none">
                  {APP_VERSION}
                </Ltr>
              </div>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => {
              setCollapsed((value) => !value);
              setRailHovered(false);
            }}
            className="ease-sentinel p-1 rounded-sm hover:bg-elevated text-fg-dim hover:text-fg shrink-0"
            aria-label={railExpanded ? dict.collapseSidebar : dict.expandSidebar}
            title={railExpanded ? dict.collapseSidebar : dict.expandSidebar}
          >
            {railExpanded ? (
              <PanelLeftClose className="w-3.5 h-3.5 rtl:rotate-180" strokeWidth={1.5} />
            ) : (
              <PanelLeftOpen className="w-3.5 h-3.5 rtl:rotate-180" strokeWidth={1.5} />
            )}
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto" aria-label={dict.groupClearing}>
          {renderNavGroups(railExpanded)}
        </nav>

        <div
          className={`border-t border-border shrink-0 ${
            railExpanded ? 'px-3 py-2.5 space-y-1' : 'py-2.5 flex justify-center'
          }`}
          title={dict.guardrailValue}
        >
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-pass-ink">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" strokeWidth={1.6} />
            {railExpanded ? <Ltr>{dict.guardrailValue}</Ltr> : null}
          </div>
          {railExpanded ? (
            <p className="text-[10.5px] text-fg-dim leading-snug">{dict.disclaimerShort}</p>
          ) : null}
        </div>
      </aside>

      {/* Mobile Slide-Over Navigation Drawer from inline-start */}
      {mobileOpen ? (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex bg-black/70">
          <div className="w-[248px] max-w-[84vw] bg-surface border-e border-border-strong flex flex-col h-full shadow-popover">
            <div className="h-[44px] px-3 border-b border-border flex items-center justify-between">
              <div className="flex items-center gap-2">
                <SentinelLogo className="w-4 h-4 text-fg" />
                <span translate="no" className="notranslate text-[13px] font-semibold tracking-[-0.02em] text-fg">
                  Sentinel Gateway
                </span>
                <Ltr className="px-1.5 py-0.5 rounded-sm bg-elevated text-[10px] font-mono text-fg-dim leading-none">
                  {APP_VERSION}
                </Ltr>
              </div>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="p-1 rounded-sm hover:bg-elevated text-fg-muted"
                aria-label={dict.closeNav}
              >
                <X className="w-4 h-4" strokeWidth={1.5} />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto" aria-label={dict.openNav}>
              {renderNavGroups(false)}
            </nav>
            <div className="px-3 py-3 border-t border-border text-[11px] text-fg-dim leading-snug">
              {dict.disclaimerShort}
            </div>
          </div>
          <div className="flex-1" onClick={() => setMobileOpen(false)} />
        </div>
      ) : null}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 lg:ms-16">
        {/* Top Bar (52px desktop, wraps only on narrow mobile viewports) */}
        <header className="no-print app-header min-h-[52px] lg:h-[52px] px-3 md:px-4 py-1.5 lg:py-0 border-b border-border bg-surface flex flex-wrap lg:flex-nowrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-1.5 rounded-md bg-elevated text-fg-muted hover:text-fg"
              aria-label={dict.openNav}
            >
              <Menu className="w-4 h-4" strokeWidth={1.5} />
            </button>
            <div className="min-w-0">
              <h1 className="text-[13.5px] font-semibold tracking-[-0.02em] text-fg leading-none truncate">
                {t.nav[workspace].label}
              </h1>
              <span className="hidden lg:block text-[10.5px] text-fg-dim truncate mt-1">
                {dict.appSubtitle}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {workspace === 'mission' ? (
              <button
                type="button"
                onClick={() => runAuditRef.current?.()}
                className={`ease-sentinel inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                  auditRunning
                    ? 'bg-block text-white hover:bg-red-400'
                    : 'bg-pass text-[#04130f] hover:bg-[#34d399] command-primary'
                }`}
              >
                {auditRunning ? (
                  <X className="w-3 h-3" strokeWidth={1.9} />
                ) : (
                  <Play className="w-3 h-3" strokeWidth={1.9} />
                )}
                {auditRunning ? dict.stopAudit : dict.runAgent}
              </button>
            ) : null}

            <HealthPill
              health={health}
              onRefresh={pingHealth}
              onlineLabel={dict.online}
              offlineLabel={dict.offline}
              locale={locale}
            />

            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="ease-sentinel hidden 2xl:inline-flex items-center gap-2 px-2 py-1 rounded-md bg-elevated hover:bg-subtle text-[11px] text-fg-muted hover:text-fg transition-colors"
            >
              <Search className="w-3 h-3 text-fg-dim" strokeWidth={1.6} />
              <span>{dict.commandHint}</span>
              <kbd className="ltr-pin px-1 py-0.5 text-[10px] font-mono rounded-sm bg-bg text-fg-dim leading-none">
                <Ltr>Cmd+K</Ltr>
              </kbd>
            </button>

            <div
              className="inline-flex items-center p-0.5 rounded-md bg-elevated"
              role="group"
              aria-label={locale === 'ar' ? 'اللغة' : 'Language'}
            >
              <button
                type="button"
                onClick={() => setLocale('en')}
                aria-pressed={locale === 'en'}
                className={`ease-sentinel px-1.5 py-0.5 rounded-sm text-[10.5px] font-mono font-medium transition-colors ${
                  locale === 'en' ? 'bg-surface text-fg' : 'text-fg-dim hover:text-fg'
                }`}
              >
                EN
              </button>
              <button
                type="button"
                onClick={() => setLocale('ar')}
                aria-pressed={locale === 'ar'}
                className={`ease-sentinel px-1.5 py-0.5 rounded-sm text-[10.5px] font-mono font-medium transition-colors ${
                  locale === 'ar' ? 'bg-surface text-fg' : 'text-fg-dim hover:text-fg'
                }`}
              >
                عربي
              </button>
            </div>

            <button
              type="button"
              onClick={() => setTheme((th) => (th === 'dark' ? 'light' : 'dark'))}
              className="ease-sentinel p-1.5 rounded-md bg-elevated hover:bg-subtle text-fg-muted hover:text-fg transition-colors"
              title={theme === 'dark' ? dict.switchToLight : dict.switchToDark}
              aria-label={theme === 'dark' ? dict.switchToLight : dict.switchToDark}
            >
              {theme === 'dark' ? (
                <Sun className="w-3.5 h-3.5" strokeWidth={1.5} />
              ) : (
                <Moon className="w-3.5 h-3.5" strokeWidth={1.5} />
              )}
            </button>
          </div>
        </header>

        {/* Print Header */}
        <div className="print-only px-6 pt-4 pb-3 border-b border-border">
          <div className="flex justify-between items-center gap-4">
            <div>
              <h1 className="text-base font-semibold text-fg">
                {dict.appFullName} — Forensic Evidence Packet
              </h1>
              <p className="text-[11px] text-fg-muted mt-0.5">{dict.disclaimerBanner}</p>
            </div>
            <Ltr className="text-[10px] font-mono text-fg-dim whitespace-nowrap">
              {new Date().toISOString()}
            </Ltr>
          </div>
        </div>

        {/* Workspace Viewport */}
        <main
          className={`print-full flex-1 min-h-0 min-w-0 ${
            isTerminalView
              ? 'flex flex-col lg:overflow-hidden'
              : 'overflow-y-auto px-4 py-4 md:px-6 md:py-5'
          }`}
        >
          {workspace === 'mission' ? (
            <ErrorBoundary locale={locale} label={t.nav.mission.label}>
              <AgentMissionControl
                locale={locale}
                onNavigate={selectWorkspace}
                onRunCreated={setLatestRun}
                runActionRef={runAuditRef}
                onRunningChange={setAuditRunning}
              />
            </ErrorBoundary>
          ) : null}

          {workspace !== 'mission' ? (
            <div className="max-w-[1480px] w-full mx-auto">
              {workspace === 'clearing' ? (
                <ErrorBoundary locale={locale} label={t.nav.clearing.label}>
                  <Suspense fallback={<WorkspaceSkeleton label={dict.loadingWorkspace} />}>
                    <ClearingDesk locale={locale} onRunCreated={setLatestRun} />
                  </Suspense>
                </ErrorBoundary>
              ) : null}
              {workspace === 'vision' ? (
                <ErrorBoundary locale={locale} label={t.nav.vision.label}>
                  <Suspense fallback={<WorkspaceSkeleton label={dict.loadingWorkspace} />}>
                    <VisionExtractor locale={locale} />
                  </Suspense>
                </ErrorBoundary>
              ) : null}
              {workspace === 'studio' ? (
                <ErrorBoundary locale={locale} label={t.nav.studio.label}>
                  <Suspense fallback={<WorkspaceSkeleton label={dict.loadingWorkspace} />}>
                    <BatchAndPolicyStudio latestRunId={latestRun?.runId} />
                  </Suspense>
                </ErrorBoundary>
              ) : null}
              {workspace === 'merkle' ? (
                <ErrorBoundary locale={locale} label={t.nav.merkle.label}>
                  <Suspense fallback={<WorkspaceSkeleton label={dict.loadingWorkspace} />}>
                    <MerkleVerifier latestProof={latestRun} />
                  </Suspense>
                </ErrorBoundary>
              ) : null}
              {workspace === 'lab' ? (
                <ErrorBoundary locale={locale} label={t.nav.lab.label}>
                  <Suspense fallback={<WorkspaceSkeleton label={dict.loadingWorkspace} />}>
                    <HitlArenaProtocolLab locale={locale} />
                  </Suspense>
                </ErrorBoundary>
              ) : null}
              {workspace === 'audit' ? (
                <ErrorBoundary locale={locale} label={t.nav.audit.label}>
                  <Suspense fallback={<WorkspaceSkeleton label={dict.loadingWorkspace} />}>
                    <AuditSlaDocs />
                  </Suspense>
                </ErrorBoundary>
              ) : null}
            </div>
          ) : null}
        </main>

        {/* Slim Grounded Footer (26px desktop) */}
        <footer className="app-footer min-h-[26px] lg:h-[26px] border-t border-border bg-surface px-3 md:px-4 py-1 lg:py-0 text-[10px] text-fg-dim flex flex-wrap items-center justify-between gap-2 shrink-0">
          <span className="flex-1 min-w-0 truncate">{dict.disclaimerFooter}</span>
          <Ltr className="hidden md:inline font-mono text-[10px] text-fg-dim whitespace-nowrap">
            {dict.kbdHints}
          </Ltr>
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
