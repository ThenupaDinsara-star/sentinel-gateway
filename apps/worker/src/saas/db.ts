export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ success: boolean; meta?: Record<string, unknown> }>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
  batch<T = unknown>(statements: D1PreparedStatementLike[]): Promise<T[]>;
}

export interface RateLimiterLike {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface SaasEnv {
  SAAS_DB?: D1DatabaseLike;
  API_LIMITER?: RateLimiterLike;
  HEAVY_LIMITER?: RateLimiterLike;
  AUTH_LIMITER?: RateLimiterLike;
  POLAR_ENV?: string;
  POLAR_ACCESS_TOKEN?: string;
  POLAR_WEBHOOK_SECRET?: string;
  POLAR_WEBHOOK_FORMAT?: string;
  POLAR_PRODUCT_PRO_ID?: string;
  POLAR_PRODUCT_SCALE_ID?: string;
  TREASURY_WALLET?: string;
  MPP_VERIFIER_URL?: string;
  MPP_CHALLENGE_SECRET?: string;
  PQC_ATTESTATION_HMAC_SECRET?: string;
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  ADMIN_EMAILS?: string;
  ALLOWED_ORIGINS?: string;
  APP_BASE_URL?: string;
  TOTP_ENC_KEY?: string;
  AUTH_PEPPER?: string;
  INGEST_API_KEY?: string;
  PBKDF2_ITERATIONS?: string;
}

export type PlanTier = 'free' | 'pro' | 'scale';

export const PLAN_LIMITS: Record<
  PlanTier,
  {
    plan: PlanTier;
    name: string;
    priceUsd: number;
    pricingModel: string;
    monthlyQuota: number;
    maxKeys: number;
    maxPolicies: number;
    maxMembers: number;
  }
> = {
  free: {
    plan: 'free',
    name: 'Shadow Sandbox',
    priceUsd: 0,
    pricingModel: '$0 upfront — 14-day read-only shadow sandbox',
    monthlyQuota: 1000,
    maxKeys: 2,
    maxPolicies: 2,
    maxMembers: 1,
  },
  pro: {
    plan: 'pro',
    name: 'Outcome Rail (1A / 1B)',
    priceUsd: 0,
    pricingModel: 'Outcome-based: Rail 1A 15 bps ($0.075-$0.35 cap) or Rail 1B $0.12/tx + 15% won',
    monthlyQuota: 50000,
    maxKeys: 10,
    maxPolicies: 20,
    maxMembers: 5,
  },
  scale: {
    plan: 'scale',
    name: 'Enterprise / Agency / OEM',
    priceUsd: 0,
    pricingModel: 'Rail 2 OEM ($0 license, $0.08/seal) or Rail 3 Amazon 1P (80/15/5 split, $49 flat < $500)',
    monthlyQuota: 500000,
    maxKeys: 100,
    maxPolicies: 100,
    maxMembers: 25,
  },
};

export class SaasDbUnavailableError extends Error {
  readonly status = 503 as const;
  readonly code = 'SAAS_DB_NOT_CONFIGURED' as const;
  constructor(message = 'SAAS_DB D1 binding is not configured.') {
    super(message);
    this.name = 'SaasDbUnavailableError';
  }
}

export function isVitestRuntime(): boolean {
  const runtime = globalThis as typeof globalThis & {
    process?: { env?: Record<string, string | undefined> };
    navigator?: { userAgent?: string };
  };
  return (
    runtime.process?.env?.VITEST === 'true' &&
    !runtime.navigator?.userAgent?.includes('Cloudflare-Workers')
  );
}

export function getSaasDb(env?: { SAAS_DB?: D1DatabaseLike }): D1DatabaseLike {
  if (env?.SAAS_DB) {
    return env.SAAS_DB;
  }
  if (isVitestRuntime()) {
    const testDb = (globalThis as typeof globalThis & { __SENTINEL_TEST_D1__?: D1DatabaseLike })
      .__SENTINEL_TEST_D1__;
    if (testDb) return testDb;
  }
  throw new SaasDbUnavailableError();
}

export function currentMonthStartIso(): string {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-01T00:00:00.000Z`;
}

export function currentDayStartIso(): string {
  return `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`;
}
