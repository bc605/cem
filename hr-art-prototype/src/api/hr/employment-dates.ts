export function afterMonths(date: string, months: number) {
  const [year, month, day] = date.split('-').map(Number)
  const last = new Date(Date.UTC(year, month + months, 0))
  last.setUTCDate(Math.min(day, last.getUTCDate()))
  return last.toISOString().slice(0, 10)
}

export function ageAt(birth: string | null | undefined, date: string) {
  if (!birth || birth > date) return '—'
  return (
    Number(date.slice(0, 4)) - Number(birth.slice(0, 4)) - Number(date.slice(5) < birth.slice(5))
  )
}

export function serviceTime(start: string, end: string) {
  if (!start || !end || start > end) return '—'
  let months =
    (Number(end.slice(0, 4)) - Number(start.slice(0, 4))) * 12 +
    Number(end.slice(5, 7)) -
    Number(start.slice(5, 7))
  if (afterMonths(start, months) > end) months--
  const days = (Date.parse(end) - Date.parse(afterMonths(start, months))) / 86400000
  return [
    months >= 12 && Math.floor(months / 12) + ' 年',
    months % 12 && (months % 12) + ' 個月',
    (days > 0 || months === 0) && days + ' 天'
  ]
    .filter(Boolean)
    .join(' ')
}
