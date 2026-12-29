import { resolveApiUrl } from './api';

export interface SaasUser {
  id: string;
  email: string;
  displayName: string;
  emailVerified: boolean;
  role: string;
  totpEnabled: boolean;
  createdAt?: string;
}

export interface SaasWorkspace {
  id: string;
  name: string;
  slug: string;
  plan: 'free' | 'pro' | 'scale' | string;
  monthlyQuota: number;
  subscriptionStatus: string;
  currentPeriodEnd?: string | null;
  suspended?: boolean;
  role?: string;
}

export interface SaasMeResponse {
  authenticated: boolean;
  user?: SaasUser;
  workspace?: SaasWorkspace;
  role?: string;
  workspaces?: Array<{ id: string; name: string; slug: string; plan: string; role: string }>;
  usage?: { monthCount: number; monthlyQuota: number; daySpendCents: number };
  planLimits?: { monthlyQuota: number; maxKeys: number; maxPolicies: number; maxMembers: number; priceMonthlyUsd: number };
  onboarding?: { hasApiKey: boolean; hasCustomPolicy: boolean; hasVerifiedCall: boolean };
  unreadNotifications?: number;
  billing?: { mode: string; polarConfigured: boolean; status: string };
  isAdmin?: boolean;
}

export async function saasFetch<T = unknown>(
  path: string,
  init: RequestInit = {}
): Promise<{ ok: boolean; status: number; data: T & { error?: string } }> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type') && typeof init.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  const response = await fetch(resolveApiUrl(path), {
    ...init,
    headers,
    credentials: 'include',
  });
  const text = await response.text();
  let parsed: unknown = {};
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    parsed = { error: text || `HTTP_${response.status}` };
  }
  return {
    ok: response.ok,
    status: response.status,
    data: parsed as T & { error?: string },
  };
}
