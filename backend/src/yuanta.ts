import { readFile } from 'node:fs/promises'
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate'
import type { PayrollResult } from './payroll-calc.js'
export type TransferRow = { line: PayrollResult; account: string; nationalId: string }
const xml = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
function col(i: number) {
  return i < 26 ? String.fromCharCode(65 + i) : 'A' + String.fromCharCode(65 + i - 26)
}
export async function yuantaFile(rows: TransferRow[], date: string) {
  const files = unzipSync(await readFile(new URL('../assets/yuanta-header.xlsx', import.meta.url)))
  const path = 'xl/worksheets/sheet1.xml'
  let sheet = strFromU8(files[path]!)
  const headers: Record<string, string> = {
    M: '特休未休',
    N: '生日禮金',
    O: '勞健保補助',
    P: '加班',
    Q: '本期調整',
    AO: '缺卡扣薪',
    AP: '本期扣款調整',
    K: '交通津貼',
    L: '其他加項',
    AJ: '家庭照顧假',
    AK: '其他或核定請假',
    AL: '勞退自提',
    AM: '其他減項',
    AN: '現金另付'
  }
  for (const [key, name] of Object.entries(headers)) {
    const pattern = new RegExp('(<c r="' + key + '3"[^>]*><is><t>)[^<]*(</t></is></c>)')
    if (!pattern.test(sheet)) throw Error('銀行範本表頭異常')
    sheet = sheet.replace(pattern, '$1' + name + '$2')
  }
  const rendered = rows.map(({ line, account, nationalId }, i) => {
    const n = i + 4,
      p = line.items
    const values: Record<string, string | number> = {
      A: line.id,
      B: line.title,
      C: line.department,
      D: line.name,
      E: nationalId,
      F: account,
      G: date.replaceAll('-', ''),
      H: p.base,
      I: p.bonus,
      J: p.meal,
      K: p.travel,
      L: p.addition,
      AB: line.gross,
      AC: p.labor,
      AD: p.health,
      AE: p.timeDeduction,
      AL: p.pension,
      AM: p.otherDeduction,
      AN: line.cash,
      AW: line.deducted + line.cash,
      AX: line.transfer
    }
    const deductionColumns: Record<string, string> = {
      sick: 'AF',
      personal: 'AG',
      menstrual: 'AH',
      care: 'AJ',
      family: 'AJ'
    }
    for (const item of line.leaveItems) {
      const k = deductionColumns[item.category] ?? 'AK'
      values[k] = Number(values[k] ?? 0) + item.amount
    }
    if (line.sheet) {
      const s = line.sheet,
        b = line.breakdown
      Object.assign(values, {
        A: s.A,
        B: line.title,
        C: s.E,
        D: s.B,
        H: b.base,
        I: b.bonus,
        J: b.allowance - Math.min(b.allowance,p.travel!),
        K: Math.min(b.allowance,p.travel!),
        L: b.addition,
        M: b.unused,
        N: b.birthday,
        O: b.subsidy,
        P: b.overtimePay,
        Q: b.payAdjustment,
        AC: b.labor,
        AD: b.health,
        AE: b.late,
        AL: b.pension,
        AM: b.other,
        AO: b.missed,
        AP: b.deductAdjustment
      })
      if (b.leave !== line.leaveItems.reduce((n,l)=>n+l.amount,0)){
        for (const key of ['AF','AG','AH','AJ']) delete values[key]
        values.AK=b.leave
      }
    }
    const formulas: Record<string, string> = {
      AB: 'SUM(H' + n + ':AA' + n + ')',
      AW: 'SUM(AC' + n + ':AV' + n + ')',
      AX: 'AB' + n + '-AW' + n
    }
    const cells = Array.from({ length: 51 }, (_, i) => {
      const key = col(i),
        v = values[key]
      const style =
        i < 7
          ? [27, 28, 28, 29, 27, 27, 30][i]
          : ['AB', 'AC', 'AD', 'AW', 'AX', 'H'].includes(key)
            ? 31
            : i < 12
              ? 32
              : i >= 30 && i <= 47
                ? 33
                : 29
      const attr = ' r="' + key + n + '" s="' + style + '"'
      if (v === undefined) return '<c' + attr + '/>'
      if (typeof v === 'string')
        return '<c' + attr + ' t="inlineStr"><is><t>' + xml(v) + '</t></is></c>'
      return (
        '<c' +
        attr +
        '>' +
        (formulas[key] ? '<f>' + formulas[key] + '</f>' : '') +
        '<v>' +
        v +
        '</v></c>'
      )
    })
    return '<row r="' + n + '" ht="18" customHeight="1">' + cells.join('') + '</row>'
  })
  files[path] = strToU8(sheet.replace('</sheetData>', rendered.join('') + '</sheetData>'))
  return Buffer.from(zipSync(files))
}
