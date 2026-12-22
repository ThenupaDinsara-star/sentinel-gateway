import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { DICTIONARY, Ltr, type Locale } from '../i18n/index';

interface Props {
  children: React.ReactNode;
  locale?: Locale;
  label?: string;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || 'Unexpected rendering error' };
  }

  componentDidCatch(error: Error) {
    console.error('[Sentinel UI] Caught error boundary:', error?.message);
  }

  render() {
    if (this.state.hasError) {
      const dict = DICTIONARY[this.props.locale ?? 'en'];
      return (
        <div className="min-h-[320px] w-full bg-bg text-fg flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-surface border border-border rounded-lg p-5 space-y-3.5">
            <div className="flex items-center gap-2.5 text-block-ink">
              <AlertTriangle className="w-4 h-4 shrink-0" strokeWidth={1.6} />
              <h2 className="text-sm font-semibold tracking-[-0.02em]">
                {this.props.label ? `${dict.errorTitle} · ${this.props.label}` : dict.errorTitle}
              </h2>
            </div>
            <p className="text-xs text-fg-muted leading-relaxed">{dict.errorDesc}</p>
            <pre className="ltr-pin text-[11px] font-mono bg-elevated border border-border rounded-md p-3 text-fg-muted overflow-auto max-h-36">
              <Ltr>{this.state.message}</Ltr>
            </pre>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, message: '' })}
              className="ease-sentinel inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-elevated border border-border-strong text-fg hover:bg-subtle transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.6} />
              {dict.reloadView}
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
