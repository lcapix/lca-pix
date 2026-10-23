import { describe, expect, it } from 'vitest'
import { asText, money, sameMoney, sum, times, toDb, toNumber } from '@/lib/exact-money'

describe('exact money (lib/exact-money, RIGOUR.md 2.5)', () => {
  it('adds without float error: 0.1 + 0.2 is 0.3', () => {
    expect(toDb(sum(['0.1', 0.2]))).toBe('0.30000000')
    expect(0.1 + 0.2).not.toBe(0.3)
  })

  it('a long sum of cents stays exact (10,000 x $0.01 is $100.00)', () => {
    expect(toDb(sum(Array(10000).fill('0.01')), 2)).toBe('100.00')
    expect(Array(10000).fill(0.01).reduce((a, b) => a + b, 0)).not.toBe(100)
  })

  it('a product keeps eight places and rounds half up, the way accounts do', () => {
    expect(toDb(times(0.015, '25.83'))).toBe('0.38745000')
    expect(toDb(times('1', '0.123456785'))).toBe('0.12345679')
    expect(toDb(times('1.005', '1'), 2)).toBe('1.01') // a float rounds this to 1.00
  })

  it('reads a database string, a number or null; refuses anything else', () => {
    expect(money(null)).toBeNull()
    expect(money('')).toBeNull()
    expect(sum([null, null])).toBeNull()
    expect(toNumber(money('0.10320000'))).toBe(0.1032)
    expect(() => money('12abc')).toThrow(/not a money value/)
    expect(() => money(Number.NaN)).toThrow(/not a money value/)
  })

  it('compares amounts, not their text', () => {
    expect(sameMoney('5.00', 5)).toBe(true)
    expect(sameMoney('8.62000000', '8.62')).toBe(true)
    expect(sameMoney('0.005', '0.01')).toBe(false)
    expect(sameMoney(null, null)).toBe(true)
    expect(sameMoney(null, '0')).toBe(false)
    expect(asText(0.005)).toBe('0.00500000')
  })
})
