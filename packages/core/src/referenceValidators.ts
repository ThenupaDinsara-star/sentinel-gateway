/**
 * Pure, zero-dependency, Web-API-only reference validators for Sentinel Gateway v3.0.0.
 *
 * Additive module — does NOT alter existing statutory evaluators in `index.ts` or `packs/*`.
 * Never invents external API data or unverified FX rates.
 */

export interface Iso6346ValidationResult {
  valid: boolean;
  normalized: string;
  ownerCode: string | null;
  categoryId: string | null;
  serial: string | null;
  expectedCheckDigit: number | null;
  actualCheckDigit: number | null;
  reason: string | null;
}

export interface ScacValidationResult {
  valid: boolean;
  normalized: string;
  reason: string | null;
}

export interface UaeTrnValidationResult {
  valid: boolean;
  normalized: string;
  lengthValid: boolean;
  digitsOnly: boolean;
  startsWith100: boolean;
  reason: string | null;
}

export interface IbanValidationResult {
  valid: boolean;
  normalized: string;
  countryCode: string | null;
  checkDigits: string | null;
  remainder: number | null;
  reason: string | null;
}

export interface Fmc541DeadlineInput {
  lastChargeDate?: string | null;
  underlyingInvoiceReceivedDate?: string | null;
  invoiceDate?: string | null;
  disputeRequestDate?: string | null;
  disputeResolved?: boolean;
  issuerRole?: 'ocean_carrier' | 'mto' | 'nvocc';
  asOfDate?: string | null;
}

export interface Fmc541DeadlineResult {
  issuanceDeadline: string | null;
  disputeDeadline: string | null;
  carrierResponseDeadline: string | null;
  daysElapsed: number | null;
  daysRemaining: number | null;
  isIssuanceOverdue: boolean;
  isDisputeOverdue: boolean;
  isResponseOverdue: boolean;
}

// ISO 6346 letter-to-numeric mapping skipping multiples of 11 (11, 22, 33).
const ISO_6346_LETTER_VALUES: Readonly<Record<string, number>> = {
  A: 10,
  B: 12,
  C: 13,
  D: 14,
  E: 15,
  F: 16,
  G: 17,
  H: 18,
  I: 19,
  J: 20,
  K: 21,
  L: 23,
  M: 24,
  N: 25,
  O: 26,
  P: 27,
  Q: 28,
  R: 29,
  S: 30,
  T: 31,
  U: 32,
  V: 34,
  W: 35,
  X: 36,
  Y: 37,
  Z: 38,
};

const ISO_6346_WEIGHTS: readonly number[] = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512];
const ISO_6346_RE = /^[A-Z]{4}\d{7}$/;
const SCAC_RE = /^[A-Z]{4}$/;
const TRN_DIGITS_RE = /^\d{15}$/;
const IBAN_FORMAT_RE = /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Computes the ISO 6346 check digit for the first 10 characters (4 letters + 6 digits).
 */
export function computeIso6346CheckDigit(prefix10: string): number | null {
  const norm = prefix10.toUpperCase();
  if (!/^[A-Z]{4}\d{6}$/.test(norm)) return null;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const ch = norm[i];
    const value = i < 4 ? ISO_6346_LETTER_VALUES[ch] : ch.charCodeAt(0) - 48;
    if (value === undefined || value < 0) return null;
    sum += value * ISO_6346_WEIGHTS[i];
  }
  const rem = sum % 11;
  return rem === 10 ? 0 : rem;
}

/**
 * Validates an ISO 6346 shipping container number (`4 letters + 6 digits + 1 check digit`).
 * Uses exact weight table `2^i` (1..512) modulo 11.
 */
export function validateIso6346Container(code: string): Iso6346ValidationResult {
  const raw = typeof code === 'string' ? code : '';
  const normalized = raw.toUpperCase().replace(/[\s-]+/g, '').trim();

  if (!normalized) {
    return {
      valid: false,
      normalized,
      ownerCode: null,
      categoryId: null,
      serial: null,
      expectedCheckDigit: null,
      actualCheckDigit: null,
      reason: 'Container number is empty.',
    };
  }

  if (!ISO_6346_RE.test(normalized)) {
    return {
      valid: false,
      normalized,
      ownerCode: null,
      categoryId: null,
      serial: null,
      expectedCheckDigit: null,
      actualCheckDigit: null,
      reason: 'ISO 6346 container number must match 4 uppercase letters followed by 7 digits.',
    };
  }

  const ownerCode = normalized.slice(0, 3);
  const categoryId = normalized.slice(3, 4);
  const serial = normalized.slice(4, 10);
  const actualCheckDigit = normalized.charCodeAt(10) - 48;
  const expectedCheckDigit = computeIso6346CheckDigit(normalized.slice(0, 10));

  if (expectedCheckDigit === null || actualCheckDigit !== expectedCheckDigit) {
    return {
      valid: false,
      normalized,
      ownerCode,
      categoryId,
      serial,
      expectedCheckDigit,
      actualCheckDigit,
      reason: `Check digit mismatch: expected ${expectedCheckDigit}, received ${actualCheckDigit}.`,
    };
  }

  return {
    valid: true,
    normalized,
    ownerCode,
    categoryId,
    serial,
    expectedCheckDigit,
    actualCheckDigit,
    reason: null,
  };
}

/**
 * Validates a Standard Carrier Alpha Code (SCAC) — strictly 4 uppercase ASCII letters.
 */
export function validateScacCode(code: string): ScacValidationResult {
  const raw = typeof code === 'string' ? code : '';
  const normalized = raw.trim().toUpperCase();

  if (!normalized) {
    return { valid: false, normalized, reason: 'SCAC code is empty.' };
  }

  if (!SCAC_RE.test(normalized)) {
    return {
      valid: false,
      normalized,
      reason: 'SCAC code must be exactly 4 uppercase letters (A-Z) with no digits or symbols.',
    };
  }

  return { valid: true, normalized, reason: null };
}

/**
 * Validates a 15-digit UAE Federal Tax Authority TRN (digits only, starts with `100`).
 */
export function validateUaeTrn15(trn: string): UaeTrnValidationResult {
  const raw = typeof trn === 'string' ? trn : '';
  const normalized = raw.replace(/[\s-]+/g, '').trim();

  if (!normalized) {
    return {
      valid: false,
      normalized,
      lengthValid: false,
      digitsOnly: false,
      startsWith100: false,
      reason: 'UAE TRN is empty.',
    };
  }

  const digitsOnly = /^\d+$/.test(normalized);
  const lengthValid = normalized.length === 15;
  const startsWith100 = normalized.startsWith('100');

  if (!digitsOnly) {
    return {
      valid: false,
      normalized,
      lengthValid,
      digitsOnly,
      startsWith100,
      reason: 'UAE TRN must contain digits only.',
    };
  }

  if (!lengthValid) {
    return {
      valid: false,
      normalized,
      lengthValid,
      digitsOnly,
      startsWith100,
      reason: `UAE TRN must be exactly 15 digits (got ${normalized.length}).`,
    };
  }

  if (!startsWith100) {
    return {
      valid: false,
      normalized,
      lengthValid,
      digitsOnly,
      startsWith100,
      reason: 'UAE TRN must start with prefix "100".',
    };
  }

  return {
    valid: true,
    normalized,
    lengthValid: true,
    digitsOnly: true,
    startsWith100: true,
    reason: null,
  };
}

/**
 * Validates an IBAN using ISO 13616 structure and BigInt-free chunked MOD-97 checksum
 * (safe across ES2020 targets and Cloudflare Workers).
 */
export function validateIbanMod97(iban: string): IbanValidationResult {
  const raw = typeof iban === 'string' ? iban : '';
  const normalized = raw.replace(/[\s-]+/g, '').toUpperCase().trim();

  if (!normalized) {
    return {
      valid: false,
      normalized,
      countryCode: null,
      checkDigits: null,
      remainder: null,
      reason: 'IBAN is empty.',
    };
  }

  if (!IBAN_FORMAT_RE.test(normalized)) {
    return {
      valid: false,
      normalized,
      countryCode: null,
      checkDigits: null,
      remainder: null,
      reason: 'IBAN must match ISO 13616 format (2 letters + 2 digits + 11-30 alphanumeric characters).',
    };
  }

  const countryCode = normalized.slice(0, 2);
  const checkDigits = normalized.slice(2, 4);

  if (countryCode === 'AE' && normalized.length !== 23) {
    return {
      valid: false,
      normalized,
      countryCode,
      checkDigits,
      remainder: null,
      reason: `UAE (AE) IBAN must be exactly 23 characters (got ${normalized.length}).`,
    };
  }

  // Rearrange first 4 chars to the end, expand letters (A=10..Z=35), and compute mod 97 via chunked arithmetic.
  const rearranged = normalized.slice(4) + normalized.slice(0, 4);
  let remainder = 0;
  let chunk = '';

  for (let i = 0; i < rearranged.length; i++) {
    const code = rearranged.charCodeAt(i);
    if (code >= 48 && code <= 57) {
      chunk += rearranged[i];
    } else if (code >= 65 && code <= 90) {
      chunk += String(code - 55);
    } else {
      return {
        valid: false,
        normalized,
        countryCode,
        checkDigits,
        remainder: null,
        reason: 'IBAN contains invalid characters.',
      };
    }

    if (chunk.length >= 7) {
      remainder = Number(`${remainder}${chunk}`) % 97;
      chunk = '';
    }
  }

  if (chunk.length > 0) {
    remainder = Number(`${remainder}${chunk}`) % 97;
  }

  if (remainder !== 1) {
    return {
      valid: false,
      normalized,
      countryCode,
      checkDigits,
      remainder,
      reason: `MOD-97 checksum failed (remainder ${remainder}, expected 1).`,
    };
  }

  return {
    valid: true,
    normalized,
    countryCode,
    checkDigits,
    remainder: 1,
    reason: null,
  };
}

function isValidUtcIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) return false;
  const y = Number(value.slice(0, 4));
  const m = Number(value.slice(5, 7));
  const d = Number(value.slice(8, 10));
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function parseUtcMidnight(isoDate: string): number {
  return Date.UTC(
    Number(isoDate.slice(0, 4)),
    Number(isoDate.slice(5, 7)) - 1,
    Number(isoDate.slice(8, 10))
  );
}

function addCalendarDaysUtc(isoDate: string, days: number): string {
  return new Date(parseUtcMidnight(isoDate) + days * 86_400_000).toISOString().slice(0, 10);
}

function diffCalendarDaysUtc(fromIsoDate: string, toIsoDate: string): number {
  return Math.round((parseUtcMidnight(toIsoDate) - parseUtcMidnight(fromIsoDate)) / 86_400_000);
}

/**
 * Exact 46 CFR § 541.7 / § 541.8 UTC calendar-day deadline calculator.
 *
 * - § 541.7 issuance deadline: 30 calendar days from `lastChargeDate`
 *   (or `underlyingInvoiceReceivedDate` for NVOCC issuers).
 * - § 541.8(a) dispute request deadline: 30 calendar days from `invoiceDate`.
 * - § 541.8(b) carrier response deadline: 30 calendar days from `disputeRequestDate`.
 */
export function computeFmc541Deadlines(input: Fmc541DeadlineInput): Fmc541DeadlineResult {
  const safeAsOf = isValidUtcIsoDate(input.asOfDate)
    ? input.asOfDate
    : new Date().toISOString().slice(0, 10);

  const anchorDate =
    input.issuerRole === 'nvocc'
      ? isValidUtcIsoDate(input.underlyingInvoiceReceivedDate)
        ? input.underlyingInvoiceReceivedDate
        : isValidUtcIsoDate(input.lastChargeDate)
          ? input.lastChargeDate
          : null
      : isValidUtcIsoDate(input.lastChargeDate)
        ? input.lastChargeDate
        : isValidUtcIsoDate(input.underlyingInvoiceReceivedDate)
          ? input.underlyingInvoiceReceivedDate
          : null;

  const invoiceDate = isValidUtcIsoDate(input.invoiceDate) ? input.invoiceDate : null;
  const disputeRequestDate = isValidUtcIsoDate(input.disputeRequestDate)
    ? input.disputeRequestDate
    : null;

  const issuanceDeadline = anchorDate ? addCalendarDaysUtc(anchorDate, 30) : null;
  const disputeDeadline = invoiceDate ? addCalendarDaysUtc(invoiceDate, 30) : null;
  const carrierResponseDeadline = disputeRequestDate
    ? addCalendarDaysUtc(disputeRequestDate, 30)
    : null;

  const daysElapsed =
    anchorDate && invoiceDate
      ? diffCalendarDaysUtc(anchorDate, invoiceDate)
      : invoiceDate
        ? diffCalendarDaysUtc(invoiceDate, safeAsOf)
        : null;

  const daysRemaining = disputeDeadline
    ? diffCalendarDaysUtc(safeAsOf, disputeDeadline)
    : null;

  const isIssuanceOverdue =
    anchorDate && invoiceDate
      ? diffCalendarDaysUtc(anchorDate, invoiceDate) > 30
      : issuanceDeadline !== null && !invoiceDate && safeAsOf > issuanceDeadline;

  const isDisputeOverdue =
    disputeDeadline !== null && input.disputeResolved !== true && safeAsOf > disputeDeadline;

  const isResponseOverdue =
    carrierResponseDeadline !== null &&
    input.disputeResolved !== true &&
    safeAsOf > carrierResponseDeadline;

  return {
    issuanceDeadline,
    disputeDeadline,
    carrierResponseDeadline,
    daysElapsed,
    daysRemaining,
    isIssuanceOverdue,
    isDisputeOverdue,
    isResponseOverdue,
  };
}
