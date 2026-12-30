import React, { useState, useEffect, useCallback, Suspense, lazy } from 'react';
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
  Bell,
  User,
  type LucideIcon,
} from 'lucide-react';
import { APP_VERSION } from './config/version';
import { apiRequest } from './lib/api';
import { saasFetch, type SaasMeResponse } from './lib/saasApi';
import { safeStorage, STORAGE_KEYS } from './lib/storage';
import { DICTIONARY, I18N, Ltr, type Locale, type WorkspaceId } from './i18n/index';
import { SentinelLogo } from './components/Icons';
import { HealthPill, type HealthState } from './components/HealthPill';
import { CommandPalette } from './components/CommandPalette';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Skeleton } from './components/ui';
// Tab 1 eager-loaded for fast initial paint & lean entry chunk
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
const AuthPages = lazy(() =>
  import('./pages/AuthPages').then((m) => ({ default: m.AuthPages }))
);
const AccountWorkspace = lazy(() =>
  import('./pages/AccountWorkspace').then((m) => ({ default: m.AccountWorkspace }))
);
const MarketingAndLegalPages = lazy(() =>
  import('./pages/MarketingAndLegalPages').then((m) => ({ default: m.MarketingAndLegalPages }))
);
const VerifyProofPage = lazy(() =>
  import('./pages/AdminAndVerifyPages').then((m) => ({ default: m.VerifyProofPage }))
);
const AdminConsolePage = lazy(() =>
  import('./pages/AdminAndVerifyPages').then((m) => ({ default: m.AdminConsolePage }))
);
const AutonomousPages = lazy(() =>
  import('./pages/AutonomousPages').then((m) => ({ default: m.AutonomousPages }))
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
      className="py-6 space-y-5 min-h-[420px] max-w-[1040px] mx-auto w-full"
    >
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-20 w-full" />
      </div>
      <Skeleton className="h-64 w-full" />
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
  const [collapsed, setCollapsed] = useState(false);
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
  const [health, setHealth] = useState<HealthState>({
    status: 'loading',
    meta: null,
  });

  const [pathname, setPathname] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.pathname || '/' : '/'
  );
  const [me, setMe] = useState<SaasMeResponse>({ authenticated: false });

  const navigate = useCallback((to: string) => {
    if (typeof window !== 'undefined') {
      const target = to.startsWith('/') ? to : `/${to}`;
      window.history.pushState({}, '', target);
      setPathname(target.split('?')[0] || '/');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    setMobileOpen(false);
  }, []);

  const refreshMe = useCallback(async () => {
    const res = await saasFetch<SaasMeResponse>('/api/v4/auth/me');
    if (res.ok && res.data) {
      setMe(res.data);
    }
  }, []);

  useEffect(() => {
    void refreshMe();
    const onPop = () => setPathname(window.location.pathname || '/');
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [refreshMe]);

  const t = I18N[locale];
  const dict = DICTIONARY[locale];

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
        error: res.error || dict.offline,
      });
    }
  }, [dict.offline]);

  useEffect(() => {
    void pingHealth();
  }, [pingHealth]);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.classList.toggle('dark', theme === 'dark');
    root.style.colorScheme = theme;
    safeStorage.setItem(STORAGE_KEYS.theme, theme);
  }, [theme]);

  useEffect(() => {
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
    if (pathname !== '/') {
      navigate('/');
    }
    setWorkspace(id);
    setMobileOpen(false);
  }, [pathname, navigate]);

  const renderNavGroups = (isCollapsed: boolean) => (
    <div className="py-4 space-y-5">
      {NAV_GROUPS.map((group) => (
        <div key={group.groupKey} className="space-y-1">
          {!isCollapsed ? (
            <div className="px-3.5 pb-1 text-[12px] font-medium text-fg-dim">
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
                  className={`ease-sentinel relative w-full h-9 flex items-center gap-2.5 px-2.5 rounded-md text-[14px] font-medium transition-colors ${
                    active
                      ? 'bg-elevated text-fg'
                      : 'bg-transparent text-fg-muted hover:bg-elevated/60 hover:text-fg'
                  }`}
                >
                  {active ? (
                    <span
                      aria-hidden="true"
                      className="absolute start-0 top-1.5 bottom-1.5 w-[2px] rounded-full bg-pass"
                    />
                  ) : null}
                  <Icon
                    className={`w-4 h-4 shrink-0 ${active ? 'text-pass-ink' : 'text-fg-dim'}`}
                    strokeWidth={1.6}
                  />
                  {!isCollapsed ? (
                    <>
                      <span className="text-start flex-1 leading-tight truncate">
                        {t.nav[id].label}
                      </span>
                      <Ltr className="font-mono text-[11px] text-fg-dim">{shortcut}</Ltr>
                    </>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <div className="space-y-1">
        {!isCollapsed ? (
          <div className="px-3.5 pb-1 text-[12px] font-medium text-fg-dim">
            Autonomous Loops
          </div>
        ) : null}
        <div className="space-y-0.5 px-2">
          {[
            { path: '/index/agentic-readiness', label: 'Readiness Index' },
            { path: '/grade', label: 'Domain Grader' },
            { path: '/backtest', label: 'Local Backtest' },
            { path: '/grade/amazon-1p', label: 'Amazon 1P Leak' },
            { path: '/partners', label: 'Partners Portal' },
            { path: '/legal/pilot-dpa', label: 'Pilot DPA' },
            { path: '/trust-pack', label: 'CTO Trust Pack' },
          ].map((item) => {
            const active =
              pathname === item.path ||
              (item.path === '/grade' && pathname.startsWith('/grade/') && pathname !== '/grade/amazon-1p') ||
              (item.path === '/partners' && pathname.startsWith('/partners/'));
            return (
              <button
                key={item.path}
                type="button"
                onClick={() => navigate(item.path)}
                title={item.label}
                aria-current={active ? 'page' : undefined}
                className={`ease-sentinel relative w-full h-8 flex items-center gap-2.5 px-2.5 rounded-md text-[13px] font-medium transition-colors ${
                  active
                    ? 'bg-elevated text-pass-ink'
                    : 'bg-transparent text-fg-muted hover:bg-elevated/60 hover:text-fg'
                }`}
              >
                {active ? (
                  <span
                    aria-hidden="true"
                    className="absolute start-0 top-1.5 bottom-1.5 w-[2px] rounded-full bg-pass"
                  />
                ) : null}
                <span className="w-1.5 h-1.5 rounded-full bg-pass/70 shrink-0" />
                {!isCollapsed ? (
                  <span className="text-start flex-1 leading-tight truncate">{item.label}</span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-bg text-fg flex">
      {/* Slim Desktop Left Rail (208px) */}
      <aside
        className={`no-print hidden lg:flex flex-col border-e border-border bg-surface shrink-0 sticky top-0 h-screen transition-[width] duration-150 ${
          collapsed ? 'w-[56px]' : 'w-[208px]'
        }`}
      >
        <div className="h-[52px] px-3.5 border-b border-border flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <SentinelLogo className="w-[18px] h-[18px] shrink-0 text-fg" />
            {!collapsed ? (
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-[14.5px] font-semibold tracking-[-0.02em] text-fg whitespace-nowrap">
                  {dict.appName}
                </span>
                <Ltr className="px-1.5 py-0.5 rounded bg-elevated text-[11px] font-mono text-fg-dim shrink-0 leading-none">
                  {APP_VERSION}
                </Ltr>
              </div>
            ) : null}
          </div>
          {!collapsed ? (
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              className="ease-sentinel p-1 rounded-md hover:bg-elevated text-fg-dim hover:text-fg"
              aria-label={dict.collapseSidebar}
            >
              <PanelLeftClose className="w-4 h-4 rtl:rotate-180" strokeWidth={1.5} />
            </button>
          ) : null}
        </div>

        {collapsed ? (
          <div className="flex justify-center pt-3">
            <button
              type="button"
              onClick={() => setCollapsed(false)}
              className="ease-sentinel p-1.5 rounded-md hover:bg-elevated text-fg-dim hover:text-fg"
              aria-label={dict.expandSidebar}
            >
              <PanelLeftOpen className="w-4 h-4 rtl:rotate-180" strokeWidth={1.5} />
            </button>
          </div>
        ) : null}

        <nav className="flex-1 overflow-y-auto" aria-label={dict.groupClearing}>
          {renderNavGroups(collapsed)}
        </nav>

        {!collapsed ? (
          <div className="px-4 py-3.5 border-t border-border space-y-1 shrink-0">
            <div className="flex items-center gap-1.5 text-[12px] font-medium text-pass-ink">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" strokeWidth={1.6} />
              <Ltr>C &gt;= 0.88</Ltr>
            </div>
            <p className="text-[12px] text-fg-dim leading-snug">{dict.disclaimerShort}</p>
          </div>
        ) : null}
      </aside>

      {/* Mobile Slide-Over Drawer */}
      {mobileOpen ? (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex bg-black/70">
          <div className="w-[260px] max-w-[85vw] bg-surface border-e border-border-strong flex flex-col h-full shadow-popover">
            <div className="h-[52px] px-4 border-b border-border flex items-center justify-between">
              <div className="flex items-center gap-2">
                <SentinelLogo className="w-[18px] h-[18px] text-fg" />
                <span className="text-[14.5px] font-semibold tracking-[-0.02em] text-fg">
                  {dict.appName}
                </span>
                <Ltr className="px-1.5 py-0.5 rounded bg-elevated text-[11px] font-mono text-fg-dim leading-none">
                  {APP_VERSION}
                </Ltr>
              </div>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="p-1.5 rounded-md hover:bg-elevated text-fg-muted"
                aria-label={dict.closeNav}
              >
                <X className="w-4 h-4" strokeWidth={1.5} />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto" aria-label={dict.openNav}>
              {renderNavGroups(false)}
            </nav>
            <div className="px-4 py-3.5 border-t border-border text-[12px] text-fg-dim leading-snug">
              {dict.disclaimerShort}
            </div>
          </div>
          <div className="flex-1" onClick={() => setMobileOpen(false)} />
        </div>
      ) : null}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0 min-h-screen">
        {/* Minimal Top Bar (52px, NO second ticker bar) */}
        <header className="no-print app-header sticky top-0 z-30 min-h-[52px] px-4 md:px-6 py-2 border-b border-border bg-surface/95 backdrop-blur flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-1.5 rounded-md bg-elevated text-fg-muted hover:text-fg"
              aria-label={dict.openNav}
            >
              <Menu className="w-4 h-4" strokeWidth={1.6} />
            </button>
            <h1 className="text-[15px] font-semibold tracking-[-0.015em] text-fg leading-none truncate">
              {pathname === '/'
                ? t.nav[workspace].label
                : pathname === '/pricing'
                  ? 'Zero-Upfront Pricing'
                  : pathname === '/index/agentic-readiness'
                    ? 'Agentic Readiness Index'
                    : pathname === '/grade/amazon-1p'
                      ? 'Amazon 1P Estimator'
                      : pathname === '/grade' || pathname.startsWith('/grade/')
                        ? 'Domain Grader'
                        : pathname === '/backtest'
                          ? 'Local CSV Backtest'
                          : pathname === '/partners' || pathname.startsWith('/partners/')
                            ? 'Partners Portal'
                            : pathname === '/legal/pilot-dpa'
                              ? 'Pilot DPA'
                              : pathname === '/trust-pack'
                                ? 'CTO Trust Pack'
                                : pathname === '/docs'
                                  ? 'Docs'
                                  : pathname === '/founder'
                                    ? 'Founder'
                                    : pathname === '/about'
                                      ? 'About'
                                      : pathname === '/status'
                                        ? 'Status'
                                        : pathname === '/dashboard' || pathname === '/billing' || pathname === '/settings'
                                          ? 'Workspace'
                                          : pathname === '/admin'
                                            ? 'Admin'
                                            : 'Sentinel Gateway'}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <nav className="hidden xl:flex items-center gap-1 text-[12px] font-medium text-fg-muted me-1">
              <button type="button" onClick={() => navigate('/about')} className="px-2 py-1 rounded hover:bg-elevated hover:text-fg">
                About
              </button>
              <button type="button" onClick={() => navigate('/founder')} className="px-2 py-1 rounded hover:bg-elevated hover:text-fg">
                Founder
              </button>
              <button type="button" onClick={() => navigate('/pricing')} className="px-2 py-1 rounded hover:bg-elevated hover:text-fg">
                Pricing
              </button>
              <button type="button" onClick={() => navigate('/docs')} className="px-2 py-1 rounded hover:bg-elevated hover:text-fg">
                Docs
              </button>
              <button type="button" onClick={() => navigate('/status')} className="px-2 py-1 rounded hover:bg-elevated hover:text-fg">
                Status
              </button>
              {me.authenticated && (
                <button type="button" onClick={() => navigate('/dashboard')} className="px-2 py-1 rounded hover:bg-elevated hover:text-fg">
                  Dashboard
                </button>
              )}
              {me.isAdmin && (
                <button type="button" onClick={() => navigate('/admin')} className="px-2 py-1 rounded hover:bg-elevated text-pass">
                  Admin
                </button>
              )}
            </nav>

            <HealthPill
              health={health}
              onRefresh={pingHealth}
              onlineLabel={dict.online}
              offlineLabel={dict.offline}
              locale={locale}
            />

            {me.authenticated && (
              <button
                type="button"
                onClick={() => navigate('/dashboard')}
                className="relative p-1.5 rounded-md bg-elevated hover:bg-subtle text-fg-muted hover:text-fg"
                title="Notifications"
                aria-label="Notifications"
              >
                <Bell className="w-4 h-4" strokeWidth={1.5} />
                {(me.unreadNotifications || 0) > 0 && (
                  <span className="absolute -top-1 -end-1 px-1 min-w-[16px] h-4 rounded-full bg-pass text-white text-[10px] font-mono flex items-center justify-center">
                    {me.unreadNotifications}
                  </span>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => navigate(me.authenticated ? '/dashboard' : '/login')}
              className="ease-sentinel inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-elevated hover:bg-subtle text-[12px] font-medium text-fg"
            >
              <User className="w-3.5 h-3.5 text-pass" strokeWidth={1.6} />
              <span>{me.authenticated ? (me.workspace?.name || 'Account') : 'Sign In'}</span>
              {me.authenticated && me.workspace?.plan && (
                <span className="px-1.5 py-0.5 rounded bg-pass/15 text-pass text-[10px] font-mono uppercase">
                  {me.workspace.plan}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="ease-sentinel hidden md:inline-flex items-center gap-2 px-2.5 py-1.5 rounded-md bg-elevated hover:bg-subtle text-[12.5px] text-fg-muted hover:text-fg transition-colors"
            >
              <Search className="w-3.5 h-3.5 text-fg-dim" strokeWidth={1.6} />
              <span>{dict.commandHint}</span>
              <kbd className="ltr-pin px-1.5 py-0.5 text-[11px] font-mono rounded bg-bg text-fg-dim leading-none">
                <Ltr>Cmd+K</Ltr>
              </kbd>
            </button>

            <div
              className="inline-flex items-center p-0.5 rounded-md bg-elevated"
              role="group"
              aria-label="Language"
            >
              <button
                type="button"
                onClick={() => setLocale('en')}
                aria-pressed={locale === 'en'}
                className={`ease-sentinel px-2 py-1 rounded text-[12px] font-mono font-medium transition-colors ${
                  locale === 'en' ? 'bg-surface text-fg shadow-card' : 'text-fg-dim hover:text-fg'
                }`}
              >
                EN
              </button>
              <button
                type="button"
                onClick={() => setLocale('ar')}
                aria-pressed={locale === 'ar'}
                className={`ease-sentinel px-2 py-1 rounded text-[12px] font-mono font-medium transition-colors ${
                  locale === 'ar' ? 'bg-surface text-fg shadow-card' : 'text-fg-dim hover:text-fg'
                }`}
              >
                AR
              </button>
            </div>

            <button
              type="button"
              onClick={() => setTheme((th) => (th === 'dark' ? 'light' : 'dark'))}
              className="ease-sentinel p-2 rounded-md bg-elevated hover:bg-subtle text-fg-muted hover:text-fg transition-colors"
              title={theme === 'dark' ? dict.switchToLight : dict.switchToDark}
              aria-label={theme === 'dark' ? dict.switchToLight : dict.switchToDark}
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
              <h1 className="text-base font-semibold text-fg">
                {dict.appFullName} — Forensic Evidence Packet
              </h1>
              <p className="text-[12px] text-fg-muted mt-0.5">{dict.disclaimerBanner}</p>
            </div>
            <Ltr className="text-[11px] font-mono text-fg-dim whitespace-nowrap">
              {new Date().toISOString()}
            </Ltr>
          </div>
        </div>

        {/* Naturally Scrollable Workspace Viewport */}
        <main className="print-full flex-1 min-w-0">
          {pathname !== '/' ? (
            <ErrorBoundary locale={locale} label="Sentinel">
              <Suspense fallback={<WorkspaceSkeleton label={dict.loadingWorkspace} />}>
                {pathname === '/login' ||
                pathname === '/signup' ||
                pathname === '/forgot-password' ||
                pathname === '/reset-password' ||
                pathname === '/verify-email' ||
                pathname === '/accept-invite' ? (
                  <AuthPages
                    mode={pathname.slice(1) as 'login' | 'signup' | 'forgot-password' | 'reset-password' | 'verify-email' | 'accept-invite'}
                    navigate={navigate}
                    onAuthSuccess={refreshMe}
                  />
                ) : pathname === '/dashboard' || pathname === '/billing' || pathname === '/settings' ? (
                  <AccountWorkspace
                    me={me}
                    initialTab={pathname === '/billing' ? 'billing' : pathname === '/settings' ? 'settings' : 'overview'}
                    navigate={navigate}
                    refreshMe={refreshMe}
                  />
                ) : pathname === '/about' ||
                  pathname === '/founder' ||
                  pathname === '/pricing' ||
                  pathname === '/docs' ||
                  pathname === '/status' ||
                  pathname === '/contact' ||
                  pathname === '/privacy' ||
                  pathname === '/terms' ||
                  pathname === '/refund' ||
                  pathname === '/aup' ? (
                  <MarketingAndLegalPages
                    route={pathname.slice(1) as 'about' | 'founder' | 'pricing' | 'docs' | 'status' | 'contact' | 'privacy' | 'terms' | 'refund' | 'aup'}
                    navigate={navigate}
                  />
                ) : pathname === '/grade' ||
                  pathname.startsWith('/grade/') ||
                  pathname === '/index/agentic-readiness' ||
                  pathname === '/backtest' ||
                  pathname === '/partners' ||
                  pathname.startsWith('/partners/') ||
                  pathname === '/legal/pilot-dpa' ||
                  pathname === '/trust-pack' ? (
                  <AutonomousPages pathname={pathname} navigate={navigate} />
                ) : pathname.startsWith('/verify/') ? (
                  <VerifyProofPage nullifier={decodeURIComponent(pathname.slice('/verify/'.length))} navigate={navigate} />
                ) : pathname === '/admin' ? (
                  <AdminConsolePage />
                ) : (
                  <div className="mx-auto max-w-md px-4 py-12 text-center space-y-3">
                    <p className="text-sm text-fg-muted">Route not found.</p>
                    <button type="button" onClick={() => navigate('/')} className="rounded-lg bg-emerald-600 text-white px-4 py-2 text-xs">
                      Return to Command Center
                    </button>
                  </div>
                )}
              </Suspense>
            </ErrorBoundary>
          ) : workspace === 'mission' ? (
            <ErrorBoundary locale={locale} label={t.nav.mission.label}>
              <AgentMissionControl
                locale={locale}
                onNavigate={selectWorkspace}
                onRunCreated={setLatestRun}
              />
            </ErrorBoundary>
          ) : (
            <div className="max-w-[1160px] w-full mx-auto px-5 md:px-8 py-6">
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
                    <BatchAndPolicyStudio locale={locale} latestRunId={latestRun?.runId} />
                  </Suspense>
                </ErrorBoundary>
              ) : null}
              {workspace === 'merkle' ? (
                <ErrorBoundary locale={locale} label={t.nav.merkle.label}>
                  <Suspense fallback={<WorkspaceSkeleton label={dict.loadingWorkspace} />}>
                    <MerkleVerifier locale={locale} latestProof={latestRun} />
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
                    <AuditSlaDocs locale={locale} />
                  </Suspense>
                </ErrorBoundary>
              ) : null}
            </div>
          )}
        </main>

        {/* Clean Un-Truncated Wrapping Footer */}
        <footer className="app-footer border-t border-border bg-surface px-5 md:px-8 py-3 text-[12px] text-fg-dim flex flex-wrap items-center justify-between gap-3 shrink-0">
          <p className="leading-relaxed max-w-3xl">{dict.disclaimerBanner}</p>
          <div className="flex flex-wrap items-center gap-3 text-[11px]">
            <button type="button" onClick={() => navigate('/index/agentic-readiness')} className="hover:text-fg">Index</button>
            <button type="button" onClick={() => navigate('/backtest')} className="hover:text-fg">Backtest</button>
            <button type="button" onClick={() => navigate('/partners')} className="hover:text-fg">Partners</button>
            <button type="button" onClick={() => navigate('/legal/pilot-dpa')} className="hover:text-fg">Pilot DPA</button>
            <button type="button" onClick={() => navigate('/trust-pack')} className="hover:text-fg">Trust Pack</button>
            <button type="button" onClick={() => navigate('/about')} className="hover:text-fg">About</button>
            <button type="button" onClick={() => navigate('/founder')} className="hover:text-fg">Founder</button>
            <button type="button" onClick={() => navigate('/pricing')} className="hover:text-fg">Pricing</button>
            <button type="button" onClick={() => navigate('/docs')} className="hover:text-fg">Docs</button>
            <button type="button" onClick={() => navigate('/status')} className="hover:text-fg">Status</button>
            <button type="button" onClick={() => navigate('/contact')} className="hover:text-fg">Contact</button>
            <button type="button" onClick={() => navigate('/privacy')} className="hover:text-fg">Privacy</button>
            <button type="button" onClick={() => navigate('/terms')} className="hover:text-fg">Terms</button>
            <button type="button" onClick={() => navigate('/refund')} className="hover:text-fg">Refund</button>
            <button type="button" onClick={() => navigate('/aup')} className="hover:text-fg">AUP</button>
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
