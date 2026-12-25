import { describe, expect, it } from 'vitest'
import { booksDate, booksMoney, booksNumber, booksRate, booksShare, booksTonnes, isZeroText, sumText, tonnesCounted } from '@/lib/books/format'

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
  it('quantities and rates: exact text rounded half away from zero, grouped', () => {
    expect(booksNumber('27.05029327', 4)).toBe('27.0503')
    expect(booksNumber('466871.000000', 0)).toBe('466,871')
    expect(booksNumber('204224.484', 3)).toBe('204,224.484')
    expect(booksNumber('0.415466570524', 6)).toBe('0.415467')
    expect(booksNumber('999.995', 2)).toBe('1,000.00')
    expect(booksNumber('-10.000000', 0)).toBe('−10')
    expect(booksNumber('-0.4', 0)).toBe('0')
    expect(booksNumber(2080, 0)).toBe('2,080')
    expect(booksNumber('.5', 0)).toBe('1')
    expect(booksNumber('abc')).toBe('–')
    expect(booksNumber(null)).toBe('–')
    expect(booksRate('27.05029327')).toBe('$27.0503')
    expect(booksRate('-0.65196918', 'EUR')).toBe('−EUR 0.6520')
  })
  it('shares as percentages', () => {
    expect(booksShare('0.382364')).toBe('38%')
    expect(booksShare('0.050609', 1)).toBe('5.1%')
    expect(booksShare('1')).toBe('100%')
    expect(booksShare('0.3333', 1)).toBe('33.3%')
    expect(booksShare(null)).toBe('–')
  })
  it('tonnes from kilograms, and exact sums', () => {
    expect(booksTonnes('204224.484')).toBe('204.2')
    expect(booksTonnes('144.167', 3)).toBe('0.144')
    expect(booksTonnes('0.000')).toBe('0.0')
    expect(sumText(Array(12).fill('25.00'))).toBe('300.00')
    expect(sumText(['0.10', '0.20'])).toBe('0.30')
    expect(sumText(['-120.00', '24.00', null])).toBe('-96.00')
    expect(sumText(['1.005'], 2)).toBe('1.00')
  })
  it('a year with nothing counted has no tonnes, and never reads as zero', () => {
    expect(tonnesCounted('0.000', 0)).toBeNull()
    expect(tonnesCounted(null, 0)).toBeNull()
    expect(tonnesCounted('0.000', 2)).toBe('0.0') // two lines that add up to nothing are a counted zero
    expect(tonnesCounted('204224.484', 3)).toBe('204.2')
    expect(tonnesCounted('5000', 0)).toBe('5.0') // a figure is always shown, lines listed or not
  })
})
