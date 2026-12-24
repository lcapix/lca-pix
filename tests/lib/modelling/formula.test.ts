/** R9c: formulas. Answers from docs/testing/v2-sprint/T3-hand.md, worked by hand before the code. */
import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { amountOf } from '@/lib/model/formula'

const names = { length: '2.4', width: '0.6', thick: '1.5', density: '7.85', scrap: '0.08', holes: '12', coats: '2', speed: '3.5' }
const right: Array<[string, string]> = [
  ['2.5', '2.5'], ['length*width', '1.44'], ['length*width*thick*density', '16.956'], ['length*width*thick*density*(1+scrap)', '18.31248'], ['2+3*4', '14'], ['(2+3)*4', '20'],
  ['10-4-3', '3'], ['24/4/2', '3'], ['2^3^2', '512'], ['-2+5', '3'], ['2*-3+10', '4'], ['holes*0.35/60', '0.07'], ['max(length, 3)*2', '6'], ['min(coats, 3, 1.5)', '1.5'],
  ['ceil(length/speed*10)', '7'], ['floor(7.9)+round(2.5)', '10'], ['0.1+0.2', '0.3'], ['LENGTH * Width', '1.44'], ['sqrt(16)*coats', '8'], ['1/(1-scrap)', '1.086956522'],
]
const broken: Array<[string, RegExp]> = [
  ['', /the formula is empty/], ['length*', /ends too early, after "\*"/], ['(length+width', /a bracket is opened and never closed/], ['length*wdth', /no parameter called wdth/], ['length/0', /divides by zero/],
  ['width-length', /cannot be below zero/], ['length width', /missing before "width"/], ['tan(3)', /no function called tan/], ['length; width', /";" cannot be used/], ['sqrt(0-4)', /square root of a number below zero/],
]
describe('formulas (R9c)', () => {
  it.each(right)('%s', (f, answer) => expect(amountOf(f, names).quantity).toBe(answer))
  it.each(broken)('refuses "%s" in words', (f, why) => expect(() => amountOf(f, names)).toThrow(why))
  it('checks units where the parameters say theirs', () => {
    const u = { length: { value: '2.4', unit: 'm' }, width: { value: '0.6', unit: 'm' }, thick: { value: '1.5', unit: 'mm' }, density: { value: '7.85', unit: 'kg/m2/mm' }, coats: '2' }
    expect(amountOf('length*width*thick*density', u, 'kg').quantity).toBe('16.956')
    expect(() => amountOf('length*width*thick*density', u, 'kWh')).toThrow('the answer is in kg, and this amount is in kWh')
    expect(() => amountOf('length+thick', u, 'm')).toThrow('m and mm together')
    expect(amountOf('coats*0.12', u, 'kg').quantity).toBe('0.24')
  })
  it('never runs a formula as code', () => {
    expect(readFileSync('lib/model/formula.ts', 'utf8')).not.toMatch(/\beval\s*\(|new Function|require\(/)
    for (const f of ['constructor', '__proto__', 'constructor(1)', 'toString()', 'process.exit(1)']) expect(() => amountOf(f, names)).toThrow()
  })
})
