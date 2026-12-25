import { describe, expect, it } from 'vitest'
import {
  companyFull, companyMaxBytes, COMPANY_FILES_DEFAULT_BYTES, FILE_MAX_BYTES, FILES_PER_DROP, fileTooLarge, sizeWords, planDrop, roomWords, type Room,
} from '@/lib/uploads/limits'

const MB = 1024 * 1024
const room = (used: number, company = 250 * MB): Room => ({ file_bytes: FILE_MAX_BYTES, company_bytes: company, used_bytes: used, per_drop: FILES_PER_DROP })

describe('R6.7 limits', () => {
  it('are 40 MB a file, 250 MB a company and 50 files a drop', () => {
    expect(FILE_MAX_BYTES).toBe(41_943_040) // migrate-235's CHECK on document_files.size_bytes
    expect(COMPANY_FILES_DEFAULT_BYTES).toBe(250 * MB)
    expect(FILES_PER_DROP).toBe(50)
  })

  it('take the company limit from the setting when it is a positive number of MB', () => {
    expect(companyMaxBytes('500')).toBe(500 * MB)
    expect(companyMaxBytes('0.5')).toBe(MB / 2)
    for (const bad of [undefined, '', 'abc', '0', '-3', 'Infinity']) expect(companyMaxBytes(bad)).toBe(250 * MB)
  })

  it('say sizes in MB a person reads', () => {
    expect(sizeWords(16_777_216)).toBe('16.0 MB')
    expect(sizeWords(250 * MB)).toBe('250 MB')
    expect(sizeWords(4135)).toBe('4 KB')
    expect(sizeWords(20_971)).toBe('20 KB')
    expect(sizeWords(0)).toBe('0 KB')
    expect(sizeWords(300)).toBe('1 KB')
    expect(roomWords(room(17 * MB))).toBe('Up to 40.0 MB a file and 50 files a drop; the company keeps 17.0 MB of the 250 MB it may keep.')
  })

  it('name the file and say what to do', () => {
    expect(fileTooLarge('itac.xlsx', 45 * MB)).toBe('itac.xlsx is 45.0 MB, and one file can be at most 40.0 MB. Nothing was kept. Save a smaller copy (one sheet, one year, or only the pages needed) and drop that.')
    expect(companyFull('bills.pdf', 3 * MB, 248 * MB, 250 * MB)).toBe('bills.pdf (3.0 MB) does not fit: the company keeps 248 MB of files and may keep 250 MB, so 2.0 MB is left. Nothing was kept. LCAPIX can raise the limit for the company.')
  })

  it('check a drop in order: the first 50, each under 40 MB, each still fitting with the ones before it', () => {
    const f = (name: string, size: number) => ({ name, size })
    const files = [f('a.csv', 10 * MB), f('huge.xlsx', 41 * MB), f('b.csv', 20 * MB), f('c.csv', 25 * MB), f('d.csv', 5 * MB)]
    const out = planDrop(files, room(200 * MB))
    expect(out.send.map((x) => x.name)).toEqual(['a.csv', 'b.csv', 'd.csv'])
    expect(out.refused.map((x) => x.name)).toEqual(['huge.xlsx', 'c.csv'])
    expect(out.refused[0].why).toBe(fileTooLarge('huge.xlsx', 41 * MB))
    expect(out.refused[1].why).toBe(companyFull('c.csv', 25 * MB, 230 * MB, 250 * MB))

    const many = Array.from({ length: 53 }, (_, i) => f(`bill-${i + 1}.pdf`, 1000))
    const big = planDrop(many, room(0))
    expect(big.send).toHaveLength(50)
    expect(big.refused.map((x) => x.name)).toEqual(['bill-51.pdf', 'bill-52.pdf', 'bill-53.pdf'])
    expect(big.refused[0].why).toBe('Not sent: one drop takes at most 50 files. Drop bill-51.pdf and the others after it next.')
  })

  it('send a file that fills the room exactly', () => {
    expect(planDrop([{ name: 'last.csv', size: MB }], room(249 * MB)).send).toHaveLength(1)
    expect(planDrop([{ name: 'over.csv', size: MB + 1 }], room(249 * MB)).send).toHaveLength(0)
  })

  it('a 3D file that is too large says what to do with a 3D file, not with a spreadsheet', () => {
    expect(fileTooLarge('mount.STEP', 62 * 1024 * 1024)).toBe('mount.STEP is 62.0 MB, and one file can be at most 40.0 MB. Nothing was kept. Export the part alone, without threads or lettering, and drop that. You can still type what it weighs on the Library.')
    expect(fileTooLarge('ledger.xlsx', 62 * 1024 * 1024)).toMatch(/Save a smaller copy \(one sheet, one year, or only the pages needed\)/)
  })
})
