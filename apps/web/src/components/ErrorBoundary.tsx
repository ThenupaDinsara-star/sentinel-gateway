import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || 'Unexpected rendering error' };
  }

  componentDidCatch(error: Error) {
    // Keep console diagnostic minimal without leaking secrets
    console.error('[Sentinel UI] Caught error boundary:', error?.message);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-bg text-fg flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-surface border border-border rounded-lg p-6 space-y-4">
            <div className="flex items-center gap-3 text-block">
              <AlertTriangle className="w-5 h-5 shrink-0" strokeWidth={1.5} />
              <h1 className="text-sm font-semibold tracking-tight">Workbench Display Recovery</h1>
            </div>
            <p className="text-xs text-fg-muted leading-relaxed">
              An unexpected error occurred while rendering this workspace. Your API gateway and ledger data are unaffected.
            </p>
            <pre className="ltr-pin text-[11px] font-mono bg-elevated border border-border rounded-md p-3 text-fg-muted overflow-auto max-h-40">
              {this.state.message}
            </pre>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, message: '' })}
              className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-md bg-elevated border border-border-strong hover:bg-subtle transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} />
              Reset View
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
