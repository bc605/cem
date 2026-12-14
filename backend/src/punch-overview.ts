import {
  dayKind,
  dutyForDate,
  shiftBounds,
  type Duty,
} from "./attendance-rules.js";
import type { SqlExecutor } from "./db.js";
import { scheduledDuty } from './schedules.js';
import { taipeiDate } from "./probation.js";

type PunchDay = {
  scheduleKind?: "work"|"rest"|null;
  employeeId: string;
  date: string;
  duty: Duty;
  arrival: number | null;
  departure: number | null;
  excused: number[][];
};

function workingIntervals(start: number, end: number, excluded: number[][]) {
  const result: [number, number][] = [];
  let cursor = start;
  for (const [from, to] of excluded.sort((a, b) => a[0]! - b[0]!)) {
    if (to! <= cursor || from! >= end) continue;
    if (cursor < from!) result.push([cursor, from!]);
    cursor = Math.min(end, Math.max(cursor, to!));
  }
  if (cursor < end) result.push([cursor, end]);
  return result;
}

export function assessPunchDay(row: PunchDay, now: number) {
  const shift = dutyForDate(row.duty, row.date);
  const bounds = shiftBounds(shift),
    flex = shift.options?.flexMinutes ?? 0;
  const offset =
    row.arrival === null
      ? 0
      : Math.min(flex, Math.max(-flex, row.arrival - bounds.start));
  function intervals(delta: number) {
    const excluded = [...row.excused];
    if (shift.breakStart && shift.breakMinutes)
      excluded.push([
        bounds.pause + delta,
        bounds.pause + delta + shift.breakMinutes,
      ]);
    return workingIntervals(bounds.start + delta, bounds.end + delta, excluded);
  }
  const required = intervals(offset);
  const latestStart = intervals(flex)[0]?.[0] ?? required[0]?.[0];
  const finish = required.at(-1)?.[1];
  const issues: string[] = [];
  let late = 0, early = 0;
  if (!required.length || latestStart === undefined || finish === undefined)
    return { issues, late, early };
  if (row.arrival === null) {
    if (row.departure !== null || now > latestStart) issues.push("缺上班卡");
  } else {
    late = intervals(flex).reduce(
      (sum, [a, b]) => sum + Math.max(0, Math.min(row.arrival!, b) - a),
      0,
    );
    if (late) issues.push("遲到 " + late + " 分鐘");
  }
  if (row.departure === null) {
    if (now > finish) issues.push("缺下班卡");
  } else {
    early = required.reduce(
      (sum, [a, b]) => sum + Math.max(0, b - Math.max(a, row.departure!)),
      0,
    );
    if (early) issues.push("早退 " + early + " 分鐘");
  }
  return { issues, late, early };
}

export async function monthlyPunchOverview(
  db: SqlExecutor,
  month: string,
  employeeId?: string | string[],adminId?:number,
) {
  const now = new Date();
  const today = taipeiDate(now);
  const rows = await db.query<PunchDay>(
    `
    WITH dates AS (
      SELECT day::date AS day FROM generate_series(($1||'-01')::date,
        (($1||'-01')::date+interval '1 month - 1 day')::date,interval '1 day') day
    ), punches AS (
      SELECT p.employee_id,p.work_date,min(p.duty_id) AS duty_id,
        min(p.occurred_at) FILTER (WHERE p.action='in') AS arrival,
        max(p.occurred_at) FILTER (WHERE p.action='out') AS departure
      FROM attendance_punches p JOIN dates ON day=p.work_date
      WHERE ($2::text[] IS NULL OR p.employee_id=ANY($2)) GROUP BY p.employee_id,p.work_date
    ), scheduled AS (
      SELECT a.employee_id,day,a.duty_id FROM attendance_assignments a JOIN employees e ON e.id=a.employee_id
      JOIN attendance_settings s ON s.id=a.duty_id
      JOIN dates ON day>=greatest(a.starts,s.starts,e.hire_date)
        AND day<=least(a.ends,s.ends,'infinity'::date)
      WHERE s.status IN ('published','retired') AND coalesce(
        (SELECT ev.after_summary->>'status' FROM audit_events ev WHERE ev.entity_type='employee'
          AND ev.entity_id=e.id AND ev.after_summary ? 'status' AND ev.before_summary->>'status' IS DISTINCT FROM ev.after_summary->>'status'
          AND coalesce(ev.effective_date,(ev.occurred_at AT TIME ZONE 'Asia/Taipei')::date)<=day
          ORDER BY coalesce(ev.effective_date,(ev.occurred_at AT TIME ZONE 'Asia/Taipei')::date) DESC,ev.id DESC LIMIT 1),
        (SELECT ev.before_summary->>'status' FROM audit_events ev WHERE ev.entity_type='employee'
          AND ev.entity_id=e.id AND ev.before_summary ? 'status' AND ev.before_summary->>'status' IS DISTINCT FROM ev.after_summary->>'status'
          AND coalesce(ev.effective_date,(ev.occurred_at AT TIME ZONE 'Asia/Taipei')::date)>day
          ORDER BY coalesce(ev.effective_date,(ev.occurred_at AT TIME ZONE 'Asia/Taipei')::date),ev.id LIMIT 1),
        e.status)='active'
        AND ($2::text[] IS NULL OR a.employee_id=ANY($2))
    )
    SELECT coalesce(p.employee_id,a.employee_id) AS "employeeId",coalesce(p.work_date,a.day)::text AS date,s.config AS duty,sd.kind AS "scheduleKind",
      floor(extract(epoch FROM ((p.arrival AT TIME ZONE 'Asia/Taipei')-p.work_date::timestamp))/60)::int AS arrival,
      floor(extract(epoch FROM ((p.departure AT TIME ZONE 'Asia/Taipei')-p.work_date::timestamp))/60)::int AS departure,
      coalesce((SELECT jsonb_agg(jsonb_build_array(l.start_min,l.end_min)) FROM attendance_leave_entries l
        WHERE l.employee_id=coalesce(p.employee_id,a.employee_id) AND l.work_date=coalesce(p.work_date,a.day) AND l.status='approved'),'[]') AS excused
    FROM punches p FULL JOIN scheduled a ON a.employee_id=p.employee_id AND a.day=p.work_date
    JOIN attendance_settings s ON s.id=coalesce(p.duty_id,a.duty_id)
    LEFT JOIN employee_schedule_days sd ON sd.employee_id=coalesce(p.employee_id,a.employee_id) AND sd.work_date=coalesce(p.work_date,a.day) AND sd.duty_id=s.id AND sd.status='published'
    WHERE $3::int IS NULL OR EXISTS(SELECT 1 FROM employee_scope_at(coalesce(p.employee_id,a.employee_id),coalesce(p.work_date,a.day)) o JOIN admin_effective_grants g ON g.company_id=o.company_id
    AND (g.department_id IS NULL OR g.department_id=o.department_id) WHERE g.account_id=$3 AND g.permission='attendance.view')`,
    [month, typeof employeeId === 'string' ? [employeeId] : employeeId ?? null,adminId??null],
  );
  const holidays = rows.some(
    (r) =>
      r.duty.options?.holidayRest && r.duty.options.calendarSource === "TW",
  )
    ? (
        await db.query<{ holidays: Record<string, string> }>(
          "SELECT holidays FROM attendance_holiday_calendars WHERE year=$1",
          [Number(month.slice(0, 4))],
        )
      )[0]?.holidays
    : undefined;
  type MonthRecord = {
    lateMinutes: number;
    payrollDays: Record<string,{minutes:number,late?:number,review:string}>;
    punchDays: Record<string, string[]>;
    holidays: Record<string, string>;
    calendarUnavailable: boolean;
  };
  const people = new Map<string, MonthRecord>();
  for (const row of rows) {
    const person: MonthRecord = people.get(row.employeeId) ?? {
      lateMinutes: 0, payrollDays:{}, punchDays: {}, holidays: {}, calendarUnavailable: false,
    };
    people.set(row.employeeId, person);
    row.duty = scheduledDuty(row.duty, row.date, row.scheduleKind ?? null);
    const hasCard = row.arrival !== null || row.departure !== null;
    const usesOfficialCalendar = row.duty.options?.holidayRest && row.duty.options.calendarSource === "TW";
    if (usesOfficialCalendar && !holidays) {
      person.calendarUnavailable = true;
      continue;
    }
    const kind = dayKind(row.duty, row.date, holidays);
    if (kind === "holiday") {
      person.holidays[row.date] = (usesOfficialCalendar && holidays?.[row.date]) || "制度指定休假";
    }
    if (row.date > today) continue;
    if (kind !== "work") {
      if(kind==="unplanned")person.payrollDays[row.date]={minutes:0,review:"尚未排班，請核對應出勤日期"}
      if (hasCard) {
        person.punchDays[row.date] = [];
        person.payrollDays[row.date]={minutes:0,review:kind==='unplanned'?'未排班日有打卡，請核對班表與工資':'休假日有打卡，請核對出勤與加給'}
      }
      continue;
    }
    const elapsed = Math.floor(
      (now.getTime() - Date.parse(row.date + "T00:00:00+08:00")) / 60000,
    );
    const { issues, late, early } = assessPunchDay(row, elapsed);
    if (!hasCard && !issues.length) continue;
    const overtime=row.departure!==null && row.departure>shiftBounds(dutyForDate(row.duty,row.date)).end+(row.duty.options?.flexMinutes??0)
    if(late||early||overtime) person.payrollDays[row.date]={minutes:late+early,late,review:overtime?'班後有出勤紀錄，請核對加班或補休':''}
    person.lateMinutes += late;
    person.punchDays[row.date] = issues;
  }
  return people;
}
