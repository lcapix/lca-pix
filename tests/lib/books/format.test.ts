import { describe, expect, it } from 'vitest'
import { booksDate, booksMoney, isZeroText } from '@/lib/books/format'

describe('books money and dates', () => {
  it('shows exact text grouped, with its currency, never through a float', () => {
    expect(booksMoney('1234.57')).toBe('$1,234.57')
    expect(booksMoney('2000000.00')).toBe('$2,000,000.00')
    expect(booksMoney('-58.2', 'EUR')).toBe('−EUR 58.20')
    expect(booksMoney('0.1')).toBe('$0.10')
    expect(booksMoney(null)).toBe('–')
  })
  it('zero, and dates', () => {
    expect(isZeroText('0.00')).toBe(true)
    expect(isZeroText('-0.00')).toBe(true)
    expect(isZeroText('0.01')).toBe(false)
    expect(booksDate('2024-11-09')).toBe('9 Nov 2024')
    expect(booksDate(null)).toBe('–')
  })
})
