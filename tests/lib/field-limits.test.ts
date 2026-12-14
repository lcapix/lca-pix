import { describe, expect, it } from 'vitest';
import { decimalMax, fitToColumn, lengthError, firstLengthError, type DecimalLimit, type TextLimit } from '@/lib/field-limits';

// The helpers on the column shapes they serve. Until doc 18 (2026-12-14) these came from V1's project, case and
// component columns in COLUMN_LIMITS, which left with those tables; the shapes are the same.
const VARCHAR_100: TextLimit = { kind: 'chars', max: 100 };
const TEXT_COLUMN: TextLimit = { kind: 'bytes', max: 65_535 };
const MONEY: DecimalLimit = { kind: 'decimal', precision: 21, scale: 8 }; // cost columns since migrate-201
const QUANTITY: DecimalLimit = { kind: 'decimal', precision: 15, scale: 6 };
const HOURS: DecimalLimit = { kind: 'decimal', precision: 10, scale: 4 };

describe('lengthError', () => {
  const name = VARCHAR_100;
  const text = TEXT_COLUMN;

  it('accepts a value at the limit and refuses one past it, naming the field', () => {
    expect(lengthError('Project name', 'x'.repeat(100), name)).toBeNull();
    expect(lengthError('Project name', 'x'.repeat(101), name)).toBe('Project name must be at most 100 characters');
  });

  it('counts characters as MySQL does (code points), so an emoji is one', () => {
    expect(lengthError('Project name', '😀'.repeat(100), name)).toBeNull();
    expect(lengthError('Project name', '😀'.repeat(101), name)).not.toBeNull();
  });

  it('measures TEXT columns in UTF-8 bytes', () => {
    expect(lengthError('Description', 'x'.repeat(65_535), text)).toBeNull();
    expect(lengthError('Description', 'x'.repeat(65_536), text)).toBe('Description is too long (at most 65535 bytes)');
    // 20,000 three-byte characters are 60,000 bytes: fits. 22,000 do not.
    expect(lengthError('Description', 'é€'.repeat(10_000), text)).toBeNull();
    expect(lengthError('Description', '€'.repeat(22_000), text)).not.toBeNull();
  });

  it('ignores values that are not written as text (absent, null, objects)', () => {
    expect(lengthError('Project name', undefined, name)).toBeNull();
    expect(lengthError('Project name', null, name)).toBeNull();
    expect(lengthError('Project name', 12345, name)).toBeNull();
  });

  it('firstLengthError returns the first failing field only', () => {
    expect(
      firstLengthError([
        ['Project name', 'ok', name],
        ['Description', 'x'.repeat(70_000), text],
        ['Project name', 'x'.repeat(500), name],
      ]),
    ).toBe('Description is too long (at most 65535 bytes)');
    expect(firstLengthError([['Project name', 'ok', name]])).toBeNull();
  });
});

describe('decimalMax', () => {
  it('is the largest value DECIMAL(p, s) holds', () => {
    // numeric(21,8) since migrate-201: a number keeps fifteen digits, so the
    // largest is 9,999,999,999,999.99 (in full, ...99.99999999 rounds up to 1e13,
    // which the column refuses).
    expect(decimalMax(MONEY)).toBe(9_999_999_999_999.99);
    expect(decimalMax({ kind: 'decimal', precision: 21, scale: 8 })).toBeLessThan(1e13);
    expect(decimalMax(QUANTITY)).toBe(999_999_999.999999);
    expect(decimalMax(HOURS)).toBe(999_999.9999);
  });
});

describe('fitToColumn (text the server composes)', () => {
  it('leaves a value that fits alone and cuts one that does not, by characters', () => {
    expect(fitToColumn('short', { kind: 'chars', max: 10 })).toBe('short');
    expect(fitToColumn('😀'.repeat(12), { kind: 'chars', max: 10 })).toBe('😀'.repeat(10));
  });

  it('cuts TEXT by bytes without splitting a character', () => {
    const cut = fitToColumn('€'.repeat(30_000), TEXT_COLUMN);
    expect(new TextEncoder().encode(cut).length).toBeLessThanOrEqual(65_535);
    expect(cut).toBe('€'.repeat(21_845));
  });
});

describe('isOutOfRangeError', () => {
  it('recognises MySQL out-of-range errors only', async () => {
    const { isOutOfRangeError } = await import('@/lib/field-limits');
    expect(isOutOfRangeError({ code: 'ER_WARN_DATA_OUT_OF_RANGE', errno: 1264 })).toBe(true);
    expect(isOutOfRangeError({ code: 'ER_DATA_OUT_OF_RANGE', errno: 1690 })).toBe(true);
    expect(isOutOfRangeError({ code: 'ER_LOCK_DEADLOCK', errno: 1213 })).toBe(false);
    expect(isOutOfRangeError(null)).toBe(false);
  });
});
