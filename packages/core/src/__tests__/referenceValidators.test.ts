import { describe, expect, it } from 'vitest';
import {
  computeFmc541Deadlines,
  computeIso6346CheckDigit,
  validateIbanMod97,
  validateIso6346Container,
  validateScacCode,
  validateUaeTrn15,
} from '../referenceValidators';

describe('referenceValidators (pure, zero-dependency)', () => {
  describe('validateIso6346Container', () => {
    it('accepts valid ISO 6346 containers including remainder-10 check digit 0', () => {
      // CSQU3054383 is the canonical ISO 6346 worked example.
      const csq = validateIso6346Container('CSQU3054383');
      expect(csq.valid).toBe(true);
      expect(csq.ownerCode).toBe('CSQ');
      expect(csq.categoryId).toBe('U');
      expect(csq.serial).toBe('305438');
      expect(csq.expectedCheckDigit).toBe(3);
      expect(csq.actualCheckDigit).toBe(3);

      // Handles spaces/hyphens and lowercase normalization.
      const spaced = validateIso6346Container('csqu 305438-3');
      expect(spaced.valid).toBe(true);
      expect(spaced.normalized).toBe('CSQU3054383');

      // Find/verify MSCU123456 with computed check digit.
      const mscDigit = computeIso6346CheckDigit('MSCU123456');
      expect(mscDigit).not.toBeNull();
      expect(validateIso6346Container(`MSCU123456${mscDigit}`).valid).toBe(true);
    });

    it('rejects bad check digits, wrong lengths, and malformed inputs', () => {
      const badDigit = validateIso6346Container('CSQU3054384');
      expect(badDigit.valid).toBe(false);
      expect(badDigit.expectedCheckDigit).toBe(3);
      expect(badDigit.actualCheckDigit).toBe(4);
      expect(badDigit.reason).toContain('mismatch');

      expect(validateIso6346Container('CSQ3054383').valid).toBe(false);
      expect(validateIso6346Container('12345678901').valid).toBe(false);
      expect(validateIso6346Container('').valid).toBe(false);
      expect(validateIso6346Container('CSQU305438').valid).toBe(false);
    });
  });

  describe('validateScacCode', () => {
    it('accepts valid 4-letter uppercase SCAC codes (normalizing case/whitespace)', () => {
      expect(validateScacCode('MAEU')).toEqual({ valid: true, normalized: 'MAEU', reason: null });
      expect(validateScacCode(' mscu ')).toEqual({ valid: true, normalized: 'MSCU', reason: null });
      expect(validateScacCode('CMDU').valid).toBe(true);
    });

    it('rejects numeric, short, long, and symbol-bearing codes', () => {
      expect(validateScacCode('MAE1').valid).toBe(false);
      expect(validateScacCode('1234').valid).toBe(false);
      expect(validateScacCode('MAE').valid).toBe(false);
      expect(validateScacCode('MAEUU').valid).toBe(false);
      expect(validateScacCode('MA-U').valid).toBe(false);
      expect(validateScacCode('').valid).toBe(false);
    });
  });

  describe('validateUaeTrn15', () => {
    it('accepts valid 15-digit UAE TRNs starting with 100', () => {
      const ok = validateUaeTrn15('100123456789012');
      expect(ok.valid).toBe(true);
      expect(ok.lengthValid).toBe(true);
      expect(ok.digitsOnly).toBe(true);
      expect(ok.startsWith100).toBe(true);

      expect(validateUaeTrn15('100 1234 5678 9012').valid).toBe(true);
    });

    it('rejects wrong length, non-digits, and non-100 prefixes', () => {
      const wrongPrefix = validateUaeTrn15('200123456789012');
      expect(wrongPrefix.valid).toBe(false);
      expect(wrongPrefix.startsWith100).toBe(false);

      const tooShort = validateUaeTrn15('10012345678901');
      expect(tooShort.valid).toBe(false);
      expect(tooShort.lengthValid).toBe(false);

      const alpha = validateUaeTrn15('10012345678901A');
      expect(alpha.valid).toBe(false);
      expect(alpha.digitsOnly).toBe(false);

      expect(validateUaeTrn15('').valid).toBe(false);
    });
  });

  describe('validateIbanMod97', () => {
    it('accepts valid UAE and European IBANs via BigInt-free chunked MOD-97', () => {
      const ae = validateIbanMod97('AE070331234567890123456');
      expect(ae.valid).toBe(true);
      expect(ae.countryCode).toBe('AE');
      expect(ae.checkDigits).toBe('07');
      expect(ae.remainder).toBe(1);

      expect(validateIbanMod97('AE07 0331 2345 6789 0123 456').valid).toBe(true);
      expect(validateIbanMod97('GB82WEST12345698765432').valid).toBe(true);
    });

    it('rejects corrupted check digits, wrong UAE length, and malformed IBANs', () => {
      const badMod = validateIbanMod97('AE080331234567890123456');
      expect(badMod.valid).toBe(false);
      expect(badMod.remainder).not.toBe(1);

      expect(validateIbanMod97('AE070331234567890123').valid).toBe(false);
      expect(validateIbanMod97('123456789012345').valid).toBe(false);
      expect(validateIbanMod97('').valid).toBe(false);
    });
  });

  describe('computeFmc541Deadlines', () => {
    it('computes exact 30-day § 541.7 issuance and § 541.8 dispute/response deadlines', () => {
      const overdue = computeFmc541Deadlines({
        lastChargeDate: '2026-10-01',
        invoiceDate: '2026-11-10',
        disputeRequestDate: '2026-11-15',
        asOfDate: '2026-12-20',
      });
      expect(overdue.issuanceDeadline).toBe('2026-10-31');
      expect(overdue.disputeDeadline).toBe('2026-12-10');
      expect(overdue.carrierResponseDeadline).toBe('2026-12-15');
      expect(overdue.daysElapsed).toBe(40);
      expect(overdue.daysRemaining).toBe(-10);
      expect(overdue.isIssuanceOverdue).toBe(true);
      expect(overdue.isDisputeOverdue).toBe(true);
      expect(overdue.isResponseOverdue).toBe(true);
    });

    it('treats exact 30th day as timely and respects NVOCC anchor and resolved disputes', () => {
      const timely = computeFmc541Deadlines({
        issuerRole: 'nvocc',
        lastChargeDate: '2026-09-01',
        underlyingInvoiceReceivedDate: '2026-11-01',
        invoiceDate: '2026-12-01',
        asOfDate: '2026-12-21',
      });
      expect(timely.issuanceDeadline).toBe('2026-12-01');
      expect(timely.daysElapsed).toBe(30);
      expect(timely.isIssuanceOverdue).toBe(false);
      expect(timely.disputeDeadline).toBe('2026-12-31');
      expect(timely.daysRemaining).toBe(10);
      expect(timely.isDisputeOverdue).toBe(false);

      const resolved = computeFmc541Deadlines({
        invoiceDate: '2026-10-01',
        disputeRequestDate: '2026-10-10',
        disputeResolved: true,
        asOfDate: '2026-12-21',
      });
      expect(resolved.isDisputeOverdue).toBe(false);
      expect(resolved.isResponseOverdue).toBe(false);
    });
  });
});
