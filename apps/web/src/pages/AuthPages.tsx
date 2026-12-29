import React, { useState, useEffect } from 'react';
import { ShieldCheck, KeyRound, Mail, ArrowRight, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { saasFetch } from '../lib/saasApi';

export interface AuthPagesProps {
  mode: 'login' | 'signup' | 'forgot-password' | 'reset-password' | 'verify-email' | 'accept-invite';
  navigate: (path: string) => void;
  onAuthSuccess: () => Promise<void>;
}

export const AuthPages: React.FC<AuthPagesProps> = ({ mode, navigate, onAuthSuccess }) => {
  const params = new URLSearchParams(typeof window !== 'undefined' ? window.location.search : '');
  const initialToken = params.get('token') || '';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [workspaceName, setWorkspaceName] = useState('');
  const [token, setToken] = useState(initialToken);
  const [totpCode, setTotpCode] = useState('');
  const [challengeToken, setChallengeToken] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    setNotice(null);
    if (mode === 'verify-email' && initialToken) {
      void (async () => {
        setLoading(true);
        const res = await saasFetch('/api/v4/auth/verify-email', {
          method: 'POST',
          body: JSON.stringify({ token: initialToken }),
        });
        setLoading(false);
        if (res.ok) {
          setNotice('Email verified cleanly. You can continue to your workspace.');
          await onAuthSuccess();
        } else {
          setError(res.data.error || 'Verification link invalid or expired.');
        }
      })();
    }
  }, [mode]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const res = await saasFetch<{ requires2fa?: boolean; challengeToken?: string }>('/api/v4/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setLoading(false);
    if (!res.ok) {
      setError(res.data.error || 'Sign-in failed.');
      return;
    }
    if (res.data.requires2fa && res.data.challengeToken) {
      setChallengeToken(res.data.challengeToken);
      setNotice('Enter your 6-digit authenticator code or an 8-character recovery code.');
      return;
    }
    await onAuthSuccess();
    navigate('/dashboard');
  };

  const handle2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const res = await saasFetch('/api/v4/auth/login/2fa', {
      method: 'POST',
      body: JSON.stringify({ challengeToken, code: totpCode }),
    });
    setLoading(false);
    if (!res.ok) {
      setError(res.data.error || 'Invalid 2FA code.');
      return;
    }
    await onAuthSuccess();
    navigate('/dashboard');
  };

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const res = await saasFetch('/api/v4/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, password, displayName, workspaceName }),
    });
    setLoading(false);
    if (!res.ok) {
      setError(res.data.error || 'Registration failed.');
      return;
    }
    await onAuthSuccess();
    navigate('/dashboard');
  };

  const handleForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    await saasFetch('/api/v4/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
    setLoading(false);
    setNotice('If an account exists for that email, a password reset link has been queued.');
  };

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const res = await saasFetch('/api/v4/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ token, newPassword: password }),
    });
    setLoading(false);
    if (!res.ok) {
      setError(res.data.error || 'Password reset failed.');
      return;
    }
    setNotice('Password updated and all prior sessions revoked. You can now sign in.');
  };

  const handleAcceptInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const res = await saasFetch('/api/v4/team/accept-invite', {
      method: 'POST',
      body: JSON.stringify({ token }),
    });
    setLoading(false);
    if (!res.ok) {
      setError(res.data.error || 'Invite could not be accepted. Make sure you are signed in with the invited email.');
      return;
    }
    await onAuthSuccess();
    navigate('/dashboard');
  };

  return (
    <div className="mx-auto max-w-md px-4 py-10">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-6 shadow-sm">
        <div className="flex items-center gap-2.5 mb-4">
          <div className="h-9 w-9 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-500">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              {mode === 'login' && (challengeToken ? 'Two-Factor Verification' : 'Sign in to Sentinel Gateway')}
              {mode === 'signup' && 'Create your Sentinel Workspace'}
              {mode === 'forgot-password' && 'Reset Password'}
              {mode === 'reset-password' && 'Choose a New Password'}
              {mode === 'verify-email' && 'Email Verification'}
              {mode === 'accept-invite' && 'Accept Workspace Invite'}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Zero-Knowledge Blind Clearing &amp; Post-Quantum Control Plane
            </p>
          </div>
        </div>

        {error && (
          <div className="mb-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-300 flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}
        {notice && (
          <div className="mb-4 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300 flex items-start gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{notice}</span>
          </div>
        )}

        {mode === 'login' && !challengeToken && (
          <form onSubmit={handleLogin} className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Work Email</label>
              <input
                type="email"
                required
                dir="ltr"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090D16] px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Password</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090D16] px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-sm py-2.5 flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <span>{loading ? 'Signing in...' : 'Sign In'}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
            <div className="flex items-center justify-between pt-2 text-xs text-slate-500 dark:text-slate-400">
              <button type="button" onClick={() => navigate('/forgot-password')} className="hover:text-emerald-500">
                Forgot password?
              </button>
              <button type="button" onClick={() => navigate('/signup')} className="hover:text-emerald-500">
                Create account
              </button>
            </div>
          </form>
        )}

        {mode === 'login' && challengeToken && (
          <form onSubmit={handle2fa} className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Authenticator / Recovery Code
              </label>
              <input
                type="text"
                required
                dir="ltr"
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                placeholder="123456"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090D16] px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-sm py-2.5"
            >
              {loading ? 'Verifying...' : 'Verify 2FA'}
            </button>
          </form>
        )}

        {mode === 'signup' && (
          <form onSubmit={handleSignup} className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Your Name</label>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Ada Lovelace"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090D16] px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Workspace Name</label>
              <input
                type="text"
                value={workspaceName}
                onChange={(e) => setWorkspaceName(e.target.value)}
                placeholder="Acme Treasury"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090D16] px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Work Email</label>
              <input
                type="email"
                required
                dir="ltr"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090D16] px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Password (min 10 chars)
              </label>
              <input
                type="password"
                required
                minLength={10}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090D16] px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-sm py-2.5 flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <span>{loading ? 'Creating workspace...' : 'Start Free Workspace'}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 text-center pt-1">
              Includes 1,000 free verifications/month. Already registered?{' '}
              <button type="button" onClick={() => navigate('/login')} className="text-emerald-500 hover:underline">
                Sign in
              </button>
            </p>
          </form>
        )}

        {mode === 'forgot-password' && (
          <form onSubmit={handleForgot} className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Account Email</label>
              <input
                type="email"
                required
                dir="ltr"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090D16] px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-sm py-2.5 flex items-center justify-center gap-2"
            >
              <Mail className="h-4 w-4" />
              <span>{loading ? 'Sending...' : 'Send Reset Link'}</span>
            </button>
          </form>
        )}

        {mode === 'reset-password' && (
          <form onSubmit={handleReset} className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Reset Token</label>
              <input
                type="text"
                required
                dir="ltr"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090D16] px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">New Password (min 10 chars)</label>
              <input
                type="password"
                required
                minLength={10}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090D16] px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-sm py-2.5 flex items-center justify-center gap-2"
            >
              <KeyRound className="h-4 w-4" />
              <span>{loading ? 'Updating...' : 'Update Password'}</span>
            </button>
          </form>
        )}

        {mode === 'verify-email' && (
          <div className="space-y-3 text-xs text-slate-500 dark:text-slate-400">
            <p>{loading ? 'Verifying your email address...' : 'Click below to return to your workspace.'}</p>
            <button
              type="button"
              onClick={() => navigate('/dashboard')}
              className="w-full rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-sm py-2"
            >
              Go to Dashboard
            </button>
          </div>
        )}

        {mode === 'accept-invite' && (
          <form onSubmit={handleAcceptInvite} className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Invite Token</label>
              <input
                type="text"
                required
                dir="ltr"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090D16] px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-sm py-2.5"
            >
              {loading ? 'Joining workspace...' : 'Accept Workspace Invite'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
