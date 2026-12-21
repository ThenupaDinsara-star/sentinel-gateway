/**
 * Sentinel Gateway — Zero-dependency ES2020 drop-in embed widget.
 * Usage:
 * <script src="https://sentinel-gateway.acrn-vault.workers.dev/embed.js"
 *         data-target="#sentinel-scanner"
 *         data-theme="dark"
 *         data-mode="teaser"></script>
 */
(() => {
  'use strict';

  const DEFAULT_ORIGIN = 'https://sentinel-gateway.acrn-vault.workers.dev';
  const MIN_HEIGHT = 240;
  const MAX_HEIGHT = 2400;
  const DEFAULT_HEIGHT = 520;
  const ALLOWED_THEMES = new Set(['dark', 'light']);
  const ALLOWED_MODES = new Set(['teaser', 'full']);

  const scriptEl = document.currentScript;
  if (!scriptEl) return;

  function resolveScriptOrigin(el) {
    const src = el.getAttribute('src');
    if (!src) return DEFAULT_ORIGIN;
    try {
      const parsed = new URL(src, window.location.href);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.origin;
      }
    } catch {
      // Fall back to default production origin.
    }
    return DEFAULT_ORIGIN;
  }

  function sanitizeOption(value, allowed, fallback) {
    if (typeof value !== 'string') return fallback;
    const normalized = value.trim().toLowerCase();
    return allowed.has(normalized) ? normalized : fallback;
  }

  function resolveMountTarget(el) {
    const selector = el.getAttribute('data-target');
    if (selector && selector.trim()) {
      try {
        const found = document.querySelector(selector.trim());
        if (found) return found;
      } catch {
        // Invalid CSS selector; fall back to inserting beside script tag.
      }
    }
    const container = document.createElement('div');
    container.setAttribute('data-sentinel-widget', 'true');
    if (el.parentNode) {
      el.parentNode.insertBefore(container, el.nextSibling);
      return container;
    }
    return null;
  }

  const origin = resolveScriptOrigin(scriptEl);
  const theme = sanitizeOption(scriptEl.getAttribute('data-theme'), ALLOWED_THEMES, 'dark');
  const mode = sanitizeOption(scriptEl.getAttribute('data-mode'), ALLOWED_MODES, 'teaser');
  const target = resolveMountTarget(scriptEl);
  if (!target) return;

  const iframeUrl = new URL('/embed', origin);
  iframeUrl.searchParams.set('theme', theme);
  iframeUrl.searchParams.set('mode', mode);

  const wrapper = document.createElement('div');
  wrapper.setAttribute('data-sentinel-embed', 'true');
  wrapper.style.width = '100%';
  wrapper.style.maxWidth = '100%';
  wrapper.style.boxSizing = 'border-box';
  wrapper.style.borderRadius = '8px';
  wrapper.style.overflow = 'hidden';
  wrapper.style.border = theme === 'light' ? '1px solid #d0d7de' : '1px solid #262c36';
  wrapper.style.backgroundColor = theme === 'light' ? '#ffffff' : '#0b0d10';

  const iframe = document.createElement('iframe');
  iframe.src = iframeUrl.toString();
  iframe.title = 'Sentinel Gateway Invoice Scanner';
  iframe.loading = 'lazy';
  iframe.setAttribute(
    'sandbox',
    'allow-scripts allow-same-origin allow-forms allow-downloads'
  );
  iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
  iframe.style.width = '100%';
  iframe.style.height = `${DEFAULT_HEIGHT}px`;
  iframe.style.border = '0';
  iframe.style.display = 'block';
  iframe.style.backgroundColor = theme === 'light' ? '#ffffff' : '#0b0d10';

  const fallback = document.createElement('div');
  fallback.style.padding = '8px 12px';
  fallback.style.fontSize = '12px';
  fallback.style.lineHeight = '1.4';
  fallback.style.fontFamily = 'ui-sans-serif, system-ui, -apple-system, sans-serif';
  fallback.style.borderTop = theme === 'light' ? '1px solid #e5e7eb' : '1px solid #1f252e';
  fallback.style.color = theme === 'light' ? '#475569' : '#98a2b3';
  fallback.style.display = 'flex';
  fallback.style.justifyContent = 'space-between';
  fallback.style.alignItems = 'center';
  fallback.style.gap = '12px';

  const label = document.createElement('span');
  label.textContent = 'Sentinel Gateway Verification Widget';

  const link = document.createElement('a');
  link.href = iframeUrl.toString();
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = 'Open standalone scanner';
  link.style.color = theme === 'light' ? '#0f172a' : '#e6ebf2';
  link.style.textDecoration = 'underline';
  link.style.whiteSpace = 'nowrap';

  fallback.appendChild(label);
  fallback.appendChild(link);
  wrapper.appendChild(iframe);
  wrapper.appendChild(fallback);

  while (target.firstChild) {
    target.removeChild(target.firstChild);
  }
  target.appendChild(wrapper);

  window.addEventListener('message', (event) => {
    if (event.origin !== origin) return;
    if (event.source !== iframe.contentWindow) return;

    const data = event.data;
    if (!data || typeof data !== 'object') return;
    if (data.type !== 'sentinel:embed:resize') return;

    const rawHeight = Number(data.height);
    if (!Number.isFinite(rawHeight)) return;
    const clamped = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, Math.ceil(rawHeight)));
    iframe.style.height = `${clamped}px`;
  });
})();
