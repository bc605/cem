import { z } from "zod";
export const statutoryDays = [3, 7, 10, 14, 15, 16] as const;
export const annualConfig = z
  .object({
    mode: z.enum(["anniversary", "calendar"]),
    days: z
      .array(z.number().min(0).max(365))
      .length(6)
      .refine(
        (values) =>
          values.every(
            (v, i) => v >= statutoryDays[i]! && (!i || v >= values[i - 1]!),
          ),
        "各級天數須遞增或相同，且達法定天數",
      ),
    increment: z.number().min(1).max(365),
    cap: z.number().min(30).max(365),
  })
  .refine((v) => v.cap >= v.days[5]!, "上限須大於等於滿十年的天數");
export type AnnualConfig = z.infer<typeof annualConfig>;
export const standardAnnual: AnnualConfig = {
  mode: "anniversary",
  days: [...statutoryDays],
  increment: 1,
  cap: 30,
};
const yearOf = (s: string) => Number(s.slice(0, 4));
function advance(hire: string, months: number) {
  const year = yearOf(hire),
    month = Number(hire.slice(5, 7)) - 1 + months;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(Number(hire.slice(8)), last)))
    .toISOString()
    .slice(0, 10);
}
function monthPosition(date: string) {
  const y = yearOf(date),
    m = Number(date.slice(5, 7));
  return (
    y * 12 +
    m -
    1 +
    (Number(date.slice(8)) - 1) / new Date(Date.UTC(y, m, 0)).getUTCDate()
  );
}
function grant(hire: string, months: number, rule: AnnualConfig) {
  const years = months / 12;
  const days =
    years < 1
      ? rule.days[0]!
      : years < 2
        ? rule.days[1]!
        : years < 3
          ? rule.days[2]!
          : years < 5
            ? rule.days[3]!
            : years < 10
              ? rule.days[4]!
              : Math.min(
                  rule.cap,
                  rule.days[5]! + (years - 10) * rule.increment,
                );
  return {
    start: advance(hire, months),
    end: advance(hire, months === 6 ? 12 : months + 12),
    days,
  };
}
export function annualPeriod(hire: string, date: string, rule: AnnualConfig) {
  const year = yearOf(date),
    yearStart = year + "-01-01",
    yearEnd = year + 1 + "-01-01";
  let years = year - yearOf(hire);
  if (advance(hire, years * 12) > date) years--;
  const eligible = date >= advance(hire, 6);
  if (rule.mode === "anniversary") {
    if (!eligible) return { start: hire, end: advance(hire, 6), days: 0 };
    return grant(hire, years < 1 ? 6 : years * 12, rule);
  }
  let total = 0;
  // Include grants already vested by the requested date, split at January 1.
  const milestones = [6];
  for (
    let y = Math.max(1, year - yearOf(hire) - 1);
    y <= year - yearOf(hire);
    y++
  )
    milestones.push(y * 12);
  for (const m of milestones) {
    const g = grant(hire, m, rule);
    if (g.start > date || g.end <= yearStart || g.start >= yearEnd) continue;
    const a = g.start < yearStart ? yearStart : g.start,
      b = g.end > yearEnd ? yearEnd : g.end;
    total +=
      (g.days * (monthPosition(b) - monthPosition(a))) /
      (monthPosition(g.end) - monthPosition(g.start));
  }
  return { start: yearStart, end: yearEnd, days: total };
}
