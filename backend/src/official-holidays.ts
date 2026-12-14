import { z } from "zod";
import type { SqlExecutor } from "./db.js";
import { ApiError } from "./errors.js";
import { taipeiDate } from "./probation.js";

const catalogUrl = "https://data.gov.tw/api/v2/rest/dataset/14718";
const resource = z.object({
  resourceDescription: z.string(),
  resourceDownloadUrl: z.string(),
  resourceFormat: z.string(),
});
const catalog = z.object({
  result: z.object({ distribution: z.array(resource) }),
});
export type Calendar = {
  year: number;
  holidays: Record<string, string>;
  sourceUrl: string;
};
export async function getCalendar(
  tx: SqlExecutor,
  year: number,
): Promise<Calendar> {
  const [row] = await tx.query<Calendar>(
    'SELECT year,holidays,source_url AS "sourceUrl" FROM attendance_holiday_calendars WHERE year=$1',
    [year],
  );
  if (!row)
    throw new ApiError(422, year + " 年官方行事曆尚未取得，無法判定國定休假");
  return row;
}
export function parseCalendar(csv: string, year: number) {
  const lines = csv
    .replace(/^\uFEFF/, "")
    .trim()
    .split(/\r?\n/);
  if (lines.shift()?.trim() !== "西元日期,星期,是否放假,備註")
    throw new Error("官方行事曆欄位格式變更");
  const holidays: Record<string, string> = {};
  let count = 0;
  for (const line of lines) {
    const row = /^(\d{4})(\d{2})(\d{2}),[日一二三四五六],([02]),(.*)$/.exec(
      line.trim(),
    );
    const expected = new Date(Date.UTC(year, 0, ++count))
      .toISOString()
      .slice(0, 10);
    if (
      !row ||
      row[1] !== String(year) ||
      expected !== row.slice(1, 4).join("-")
    )
      throw new Error("官方行事曆缺日、重複或格式有誤");
    const name = row[5]!
      .trim()
      .replace(/^"(.*)"$/, "$1")
      .replace(/""/g, '"');
    if (row[4] === "2" && name) holidays[expected] = name;
  }
  if (
    count !== (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86400000 ||
    !Object.keys(holidays).length
  )
    throw new Error("官方行事曆資料不完整");
  return holidays;
}
async function download(url: string) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(15000),
    redirect: "error",
  });
  if (!response.ok) throw new Error("讀取官方行事曆失敗 " + response.status);
  return response;
}
export async function refreshCalendars(db: SqlExecutor) {
  const today = taipeiDate();
  const current = Number(today.slice(0, 4));
  const resources = catalog.parse(await (await download(catalogUrl)).json())
    .result.distribution;
  for (const entry of resources) {
    const match = /^(\d{3})年中華民國政府行政機關辦公日曆表$/.exec(
      entry.resourceDescription,
    );
    if (!match || entry.resourceFormat.toUpperCase() !== "CSV") continue;
    const year = Number(match[1]) + 1911;
    if (year < current || year > current + 2) continue;
    const url = new URL(entry.resourceDownloadUrl);
    if (url.origin !== "https://www.dgpa.gov.tw")
      throw new Error("官方日曆來源已變更");
    const holidays = parseCalendar(
      await (await download(url.href)).text(),
      year,
    );
    await db.query(
      `INSERT INTO attendance_holiday_calendars(year,holidays,source_url) VALUES($1,$2::jsonb,$3)
      ON CONFLICT(year) DO UPDATE SET holidays=EXCLUDED.holidays,source_url=EXCLUDED.source_url,updated_at=now()
      WHERE attendance_holiday_calendars.holidays<>EXCLUDED.holidays OR attendance_holiday_calendars.source_url<>EXCLUDED.source_url`,
      [year, JSON.stringify(holidays), url.href],
    );
  }
}
