import { registerSchedules, scheduledDuty } from './schedules.js';
import { monthlyPunchOverview } from "./punch-overview.js";
import { BlockList, isIP } from "node:net";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Database, SqlExecutor } from "./db.js";
import { audit } from "./audit.js";
import { scope, attendanceReaders, sessionPrincipal } from "./access-policy.js";
import { principal } from "./security.js";
import { getCalendar } from "./official-holidays.js";
import { taipeiDate } from "./probation.js";
import { columns, effective } from "./attendance-rules.js";
import {
  check,
  dayKind,
  flexDuty,
  dutyForDate,
  leaveMembers,
  leaveInterval,
  shiftBounds,
  paidDays,
  type Setting,
  type Duty,
  type Leave,
  type Point,
} from "./attendance-rules.js";

import { registerWorkLogs } from "./work-logs.js";
import { annualPeriod } from "./annual-entitlement.js";
import {
  annualPolicies,
  employeeAccess,
  employeeAnnual,
} from "./annual-policies.js";
import { proofInput, saveProof } from "./leave-proof.js";
const identity = z.object({
  employeeId: z.string().min(1).max(32),
  date: z.iso.date(),
});
const positive = z.number().int().positive();
const clockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export async function resolveDuty(tx: SqlExecutor, employeeId: string, date: string) {
  const [setting] = await tx.query<Setting>(
    "SELECT " +
      columns +
      ` FROM attendance_settings WHERE id=(
    SELECT a.duty_id FROM attendance_assignments a JOIN employees e ON e.id=a.employee_id
    WHERE a.employee_id=$1 AND a.starts<=$2 AND (a.ends IS NULL OR a.ends>=$2) AND e.status='active' AND e.hire_date<=$2 LIMIT 1)`,
    [employeeId, date],
  );
  check(
    setting && effective(setting, date) && setting.config.kind === "duty",
    "該日沒有有效值班指派",
  );
  const access = await employeeAccess(tx, employeeId, date);
  const allowed = await tx.query<{ id: number }>(
    "SELECT id FROM attendance_settings WHERE id=ANY($1::int[]) AND (status='published' OR (status='retired' AND $2::date<retired_on)) AND starts<=$2 AND (ends IS NULL OR ends>=$2)",
    [[...access.points, ...access.leaves], date],
  );
  const active = new Set(allowed.map((s) => s.id));
  const [schedule] = await tx.query<{kind:'work'|'rest'}>("SELECT kind FROM employee_schedule_days WHERE employee_id=$1 AND work_date=$2 AND duty_id=$3 AND status='published'",[employeeId,date,setting.id]);
  let config = {
    ...dutyForDate(scheduledDuty(setting.config,date,schedule?.kind ?? null), date),
    points: access.points.filter((id) => active.has(id)),
    leaves: access.leaves.filter((id) => active.has(id)),
  };
  if (config.options?.flexMinutes) {
    const [punch] = await tx.query<{ clock: string }>(
      "SELECT to_char(occurred_at AT TIME ZONE 'Asia/Taipei','HH24:MI') AS clock FROM attendance_punches WHERE employee_id=$1 AND work_date=$2 AND action='in'",
      [employeeId, date],
    );
    if (punch) config = flexDuty(config, punch.clock);
  }
  const official =
    config.options?.holidayRest && config.options.calendarSource === "TW"
      ? (await getCalendar(tx, Number(date.slice(0, 4)))).holidays
      : undefined;
  const day = dayKind(config, date, official);
  return {
    ...setting,
    config,
    day,
    holidayName: day === "holiday" ? (official?.[date] ?? null) : null,
  };
}
const entryList = `SELECT a.id,(a.proof_id IS NOT NULL) AS "hasProof",a.employee_id AS "employeeId",e.name AS "employeeName",a.work_date::text AS date,
  COALESCE(a.member_rule,l.config)->>'category' AS "leaveCategory",a.minutes,a.start_min AS "startMin",a.end_min AS "endMin",a.status,a.reason,COALESCE(a.member_name,l.name) AS "leaveName",
  CASE WHEN a.member_key IS NULL OR a.member_key='legacy' THEN l.code ELSE l.code || '/' || a.member_key END AS "leaveCode",COALESCE(a.member_rule,l.config) AS rule,d.config AS duty FROM attendance_leave_entries a JOIN employees e ON e.id=a.employee_id
  JOIN attendance_settings l ON l.id=a.leave_id JOIN attendance_settings d ON d.id=a.duty_id`;
type Entry = {
  id: number;
  employeeId: string;
  employeeName: string;
  date: string;
  startMin: number;
  endMin: number;
  minutes: number;
  status: string;
  reason: string;
  leaveName: string;
  leaveCode: string;
  rule: Leave;
  duty: Duty;
};
export function days(row: Entry) {
  return row.minutes / shiftBounds(dutyForDate(row.duty, row.date)).net;
}
function networkMatches(ip: string, ranges: string[]) {
  const address =
    ip.startsWith("::ffff:") && isIP(ip.slice(7)) === 4 ? ip.slice(7) : ip;
  const family = isIP(address) === 6 ? "ipv6" : "ipv4";
  const allow = new BlockList();
  for (const value of ranges) {
    const [network, prefix] = value.split("/");
    if (!network) continue;
    const type = isIP(network) === 6 ? "ipv6" : "ipv4";
    if (prefix === undefined) allow.addAddress(network, type);
    else allow.addSubnet(network, Number(prefix), type);
  }
  return allow.check(address, family);
}
function gpsMatches(p: Point, lat: number, lon: number) {
  const radians = (v: number) => (v * Math.PI) / 180;
  const a =
    Math.sin(radians(lat - p.latitude!) / 2) ** 2 +
    Math.cos(radians(lat)) *
      Math.cos(radians(p.latitude!)) *
      Math.sin(radians(lon - p.longitude!) / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.sqrt(Math.min(1, a))) <= p.radius!;
}
export function sameQuota(
  row: Entry,
  id: number,
  rule: Leave,
  leaveCode: string,
  date: string,
) {
  if (id === row.id) return false;
  if (
    row.rule.category !== rule.category ||
    (rule.category === "custom" && row.leaveCode !== leaveCode)
  )
    return false;
  return rule.quotaPeriod === "month"
    ? row.date.slice(0, 7) === date.slice(0, 7)
    : row.date.slice(0, 4) === date.slice(0, 4);
}
export function sumDays(rows: Entry[]) {
  return rows.reduce((n, r) => n + days(r), 0);
}
export async function quotaEntries(tx: SqlExecutor, employeeId: string, date: string) {
  const year = date.slice(0, 4);
  return tx.query<Entry>(
    entryList +
      " WHERE a.employee_id=$1 AND a.status IN ('approved','pending') AND a.work_date BETWEEN $2 AND $3",
    [employeeId, year + "-01-01", year + "-12-31"],
  );
}
function availableDays(rule: Leave, code: string, date: string, rows: Entry[]) {
  if (rule.quotaPeriod === "event") return null;
  let used = sumDays(rows.filter((r) => sameQuota(r, -1, rule, code, date)));
  if (rule.category === "sick")
    used += Math.max(
      0,
      sumDays(rows.filter((r) => r.rule.category === "menstrual")) - 3,
    );
  let remaining = rule.limitDays === null ? Infinity : rule.limitDays - used;
  const shared = ["personal", "care", "family"];
  if (shared.includes(rule.category)) {
    const commonLimit = Math.max(
      14,
      ...rows
        .filter((r) => r.rule.category === "personal")
        .map((r) => r.rule.limitDays ?? 14),
      rule.category === "personal" ? (rule.limitDays ?? 14) : 14,
    );
    remaining = Math.min(
      remaining,
      commonLimit -
        sumDays(rows.filter((r) => shared.includes(r.rule.category))),
    );
  }
  return Number.isFinite(remaining) ? Math.max(0, remaining) : null;
}
export async function annualRemaining(
  tx: SqlExecutor,
  employeeId: string,
  date: string,
  exclude?: number,
) {
  const { hire, config } = await employeeAnnual(tx, employeeId, date);
  const period = annualPeriod(hire, date, config);
  if (period.days === 0) return 0;
  const reservations = await tx.query<Entry>(
    entryList +
      " WHERE a.employee_id=$1 AND a.status IN ('pending','approved') AND a.work_date>=$2 AND a.work_date<$3 AND COALESCE(a.member_rule,l.config)->>'category'='annual' ORDER BY a.work_date",
    [employeeId, period.start, period.end],
  );
  const reserved = reservations.filter(row => row.id !== exclude);
  let used = 0;
  for (const r of reserved) if (r.date <= date) used += days(r);
  let balance = period.days - used;
  for (const r of reserved)
    if (r.date > date) {
      used += days(r);
      balance = Math.min(
        balance,
        annualPeriod(hire, r.date, config).days - used,
      );
    }
  return Math.max(0, Math.round(balance * 1e9) / 1e9);
}
async function applicableLeave(tx: SqlExecutor, duty: Awaited<ReturnType<typeof resolveDuty>>, workDate: string, leaveId: number, memberKey?: string | null) {
  const [leave] = await tx.query<Setting>(
    "SELECT " + columns + " FROM attendance_settings WHERE id=$1",
    [leaveId],
  );
  check(
    leave &&
      effective(leave, workDate) &&
      duty.config.leaves.includes(leave.id),
    "假別不在當日制度內",
  );
  const member = leaveMembers(leave).find(
    (m) => m.key === (memberKey ?? null),
  );
  check(member, "假別不在所選群組內");
  return member;
}

async function validateLeave(tx: SqlExecutor, employeeId: string, workDate: string,
  member: Awaited<ReturnType<typeof applicableLeave>>, span: ReturnType<typeof leaveInterval>,
  proofId: unknown, exclude?: number) {
  const rule = member.rule;
  check(!rule.requiresProof || proofId, "此假別須上傳證明附件");
  if (rule.unit === "day")
    check(span.days === 1, "此假別請以整個班次申請");
  const rows = (await quotaEntries(tx, employeeId, workDate)).filter(row => row.id !== exclude);
  check(
    !rows.some(
      (r) =>
        r.date === workDate &&
        r.startMin < span.to &&
        r.endMin > span.from,
    ),
    "請假時段重疊",
  );
  const available =
    rule.category === "annual"
      ? await annualRemaining(tx, employeeId, workDate, exclude)
      : availableDays(rule, member.code, workDate, rows);
  if (available !== null)
    check(span.days <= available, "可用額度不足，請送人資覆核");
}

function clockAt(minutes: number) {
  return String(Math.floor(minutes / 60) % 24).padStart(2, "0") + ":" + String(minutes % 60).padStart(2, "0");
}

export async function reviewLeave(tx:SqlExecutor,id:number,status:'approved'|'rejected'|'withdrawn',reason:string,actor:ReturnType<typeof principal>,allowWithdrawal:(employee:string)=>boolean){
      const [owner] = await tx.query<{id: string}>(
        "SELECT e.id FROM employees e JOIN attendance_leave_entries a ON a.employee_id=e.id WHERE a.id=$1 FOR UPDATE OF e", [id]);
      check(owner, "此申請不存在");
      if (status === "approved") {
        const [entry] = await tx.query<{date:string; duty_id:number; leave_id:number; member_key:string|null; proof_id:number|null; start_min:number; end_min:number; minutes:number}>(
          "SELECT work_date::text AS date,duty_id,leave_id,member_key,proof_id,start_min,end_min,minutes FROM attendance_leave_entries WHERE id=$1 AND status='pending' FOR UPDATE", [id]);
        check(entry, "此申請已處理或不存在");
        const duty = await resolveDuty(tx, owner.id, entry.date);
        check(duty.day === "work" && duty.id === entry.duty_id, "當日值班制度已變更，請重新送件");
        const member = await applicableLeave(tx, duty, entry.date, entry.leave_id, entry.member_key);
        const span = leaveInterval(duty.config, clockAt(entry.start_min), clockAt(entry.end_min));
        check(span.from === entry.start_min && span.to === entry.end_min && span.minutes === entry.minutes, "當日工時已變更，請重新送件");
        await validateLeave(tx, owner.id, entry.date, member, span, entry.proof_id, id);
      }
      const [row] = await tx.query(
        "UPDATE attendance_leave_entries SET status=$2 WHERE id=$1 AND (status='pending' OR ($3::boolean AND status='approved' AND $2='withdrawn')) RETURNING id",
        [id, status,allowWithdrawal(owner.id)],
      );
      check(row, "此申請已處理或不存在");
      await audit(
        tx,
        actor,
        status,
        "attendance_leave",
        String(id),
        {},
        { status },
        reason,
      );
      return row;
}

export function registerAttendanceWork(api: FastifyInstance, db: Database) {
  annualPolicies(api, db);
  registerSchedules(api, db);
  registerWorkLogs(api, db);
  api.post("/test-point", async (req) => {
    return testPoint(db,req.body);
  });
  api.get("/self", async (req) => {
    const id = sessionPrincipal(req)?.actor ?? (process.env.DEV_EMPLOYEE_ID || "DEMO_HR");
    const [row] = await db.query("SELECT id,name FROM employees WHERE id=$1", [
      id,
    ]);
    check(row, "本機測試身分尚未連結員工");
    return row;
  });
  api.get("/holidays/:year", async (req) => {
    const { year } = z
      .object({ year: z.coerce.number().int().min(1912).max(9999) })
      .parse(req.params);
    return getCalendar(db, year);
  });
  api.get("/employee-holidays", async (req) => {
    const { employeeId, month } = z
      .object({
        employeeId: identity.shape.employeeId,
        month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
      })
      .parse(req.query);
    const assignments = await db.query<{
      name: string;
      config: Duty;
      first: string;
      last: string;
    }>(
      `
      SELECT d.name,d.config,greatest(a.starts,d.starts,e.hire_date,($2||'-01')::date)::text AS first,
      least(a.ends,d.ends,(($2||'-01')::date+interval '1 month - 1 day')::date)::text AS last
      FROM attendance_assignments a JOIN attendance_settings d ON d.id=a.duty_id JOIN employees e ON e.id=a.employee_id
      WHERE a.employee_id=$1 AND d.status IN ('published','retired') AND a.starts < (($2||'-01')::date + interval '1 month')
      AND (a.ends IS NULL OR a.ends>=($2||'-01')::date) ORDER BY a.starts`,
      [employeeId, month],
    );
    const rows: {
      date: string;
      name: string;
      duty: string;
      review: boolean;
    }[] = [];
    let holidays: Record<string, string> | undefined;
    for (const a of assignments) {
      if (a.first > a.last) continue;
      const official =
        a.config.options?.holidayRest &&
        a.config.options.calendarSource === "TW";
      if (official && !holidays)
        holidays = (await getCalendar(db, Number(month.slice(0, 4)))).holidays;
      for (
        let t = Date.parse(a.first);
        t <= Date.parse(a.last);
        t += 86400000
      ) {
        const date = new Date(t).toISOString().slice(0, 10);
        const scheduled =
          a.config.dates.find((d) => d.date === date)?.type ??
          (a.config.mode === "fixed"
            ? a.config.week[new Date(t).getUTCDay()]
            : undefined);
        if (dayKind(a.config, date, holidays) === "holiday")
          rows.push({
            date,
            name: (official && holidays?.[date]) || "制度指定休假",
            duty: a.name,
            review: !!(
              official &&
              holidays?.[date] &&
              (scheduled === "rest" || scheduled === "regularOff")
            ),
          });
      }
    }
    return rows;
  });
  api.get("/policy", async (req) => {
    const { employeeId, date } = identity.parse(req.query);
    const duty = await resolveDuty(db, employeeId, date);
    const items = await db.query<Setting>(
      "SELECT " +
        columns +
        " FROM attendance_settings WHERE id=ANY($1::int[]) AND (status='published' OR (status='retired' AND $2::date<retired_on)) AND starts<=$2 AND (ends IS NULL OR ends>=$2)",
      [duty.config.points.concat(duty.config.leaves), date],
    );
    const usage = await quotaEntries(db, employeeId, date);
    const annual = items
      .flatMap(leaveMembers)
      .some((m) => m.rule.category === "annual")
      ? await annualRemaining(db, employeeId, date)
      : 0;
    const punches = await db.query(
      "SELECT action,occurred_at AS at,method FROM attendance_punches WHERE employee_id=$1 AND work_date=$2 ORDER BY occurred_at",
      [employeeId, date],
    );
    return {
      duty: duty.name,
      start: duty.config.start,
      end: duty.config.end,
      day: duty.day,
      holidayName: duty.holidayName,
      points: items
        .filter((s) => s.config.kind === "point")
        .map((s) => ({
          id: s.id,
          name: s.name,
          methods: (s.config as Point).methods,
        })),
      leaves: items.flatMap((s) =>
        leaveMembers(s).map((m) => ({
          id: s.id,
          key: m.key,
          groupName: s.name,
          name: m.name,
          remaining:
            m.rule.category === "annual"
              ? annual
              : availableDays(m.rule, m.code, date, usage),
          requiresProof: !!m.rule.requiresProof,
          notice: m.rule.notice,
          proof: m.rule.proof,
        })),
      ),
      punches,
    };
  });
  api.get("/record-roster", async (req) => {
    const { month, employeeId } = z
      .object({
        employeeId: z.string().optional(),
        month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
      })
      .parse(req.query);
    const overview = await monthlyPunchOverview(db, month, employeeId);
    const staff = await db.query<{ id: string }>(
      `SELECT e.id,e.name,e.nickname,d.name AS department,e.title,
      coalesce(sum(l.minutes) FILTER (WHERE l.status='approved' AND coalesce(l.member_rule,s.config)->>'category'='annual'),0)::int AS "annualMinutes"
      FROM employees e JOIN departments d ON d.id=e.department_id LEFT JOIN attendance_leave_entries l
      ON l.employee_id=e.id AND l.work_date>=($1||'-01')::date AND l.work_date<($1||'-01')::date+interval '1 month'
      LEFT JOIN attendance_settings s ON s.id=l.leave_id WHERE e.hire_date<($1||'-01')::date+interval '1 month'
      AND ($2::text IS NULL OR e.id=$2) GROUP BY e.id,d.name ORDER BY e.id`,
      [month, employeeId ?? null],
    );
    return staff.map((p) => ({ ...p, ...(overview.get(p.id) ?? {lateMinutes: 0, punchDays: {}, holidays: {}, calendarUnavailable: false}) }));
  });
  api.post("/manual-punches", async (req) => {
    const x = identity
      .extend({
        action: z.enum(["in", "out"]),
        pointId: positive,
        at: z.iso.datetime({ offset: true }),
        reason: z.string().trim().min(1).max(500),
      })
      .parse(req.body);
    return db.transaction(async (tx) => {
      await tx.query("SELECT id FROM employees WHERE id=$1 FOR UPDATE", [
        x.employeeId,
      ]);
      const duty = await resolveDuty(tx, x.employeeId, x.date);
      check(
        duty.day === "work" && duty.config.points.includes(x.pointId),
        "此日或打卡點不在員工制度內",
      );
      const instant = new Date(x.at),
        date = taipeiDate(instant),
        next = taipeiDate(new Date(Date.parse(x.date) + 86400000));
      check(instant.getTime() <= Date.now(), "打卡時間不可在未來");
      check(
        date === x.date ||
          (date === next &&
            x.action === "out" &&
            duty.config.end < duty.config.start),
        "打卡時間不屬於該工作日",
      );
      const prior = await tx.query<{ action: string; at: Date | string }>(
        "SELECT action,occurred_at AS at FROM attendance_punches WHERE employee_id=$1 AND work_date=$2",
        [x.employeeId, x.date],
      );
      check(!prior.some((p) => p.action === x.action), "同一工作日已有這張卡");
      check(
        prior.every((p) =>
          x.action === "in"
            ? instant.getTime() < new Date(p.at).getTime()
            : instant.getTime() > new Date(p.at).getTime(),
        ),
        "下班卡須晚於上班卡",
      );
      const [row] = await tx.query(
        "INSERT INTO attendance_punches(employee_id,work_date,action,duty_id,point_id,method,occurred_at) VALUES($1,$2,$3,$4,$5,'manual',$6) RETURNING id",
        [x.employeeId, x.date, x.action, duty.id, x.pointId, x.at],
      );
      await audit(
        tx,
        principal(req),
        "manual",
        "attendance_punch",
        String(row!.id),
        {},
        {
          employeeId: x.employeeId,
          workDate: x.date,
          action: x.action,
          at: x.at,
        },
        x.reason,
      );
      return row;
    });
  });
  api.get("/punches", async (req) => {
    const { month, employeeId } = z
      .object({
        employeeId: z.string().optional(),
        month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
      })
      .parse(req.query);
    return db.query(
      `SELECT a.id,e.name AS "employeeName",a.employee_id AS "employeeId",a.work_date::text AS date,
      a.action,a.occurred_at AS at,a.method,coalesce(p.name,'補卡核定') AS point,d.name AS duty FROM attendance_punches a
      JOIN employees e ON e.id=a.employee_id LEFT JOIN attendance_settings p ON p.id=a.point_id JOIN attendance_settings d ON d.id=a.duty_id
      WHERE a.work_date>=($1||'-01')::date AND a.work_date<($1||'-01')::date + interval '1 month' AND ($2::text IS NULL OR a.employee_id=$2) AND ($3::text[] IS NULL OR a.employee_id=ANY($3)) ORDER BY a.occurred_at DESC`,
      [month, employeeId ?? null, attendanceReaders(req)],
    );
  });
  api.post("/punches", async (req) => {
    const x = identity
      .extend({
        pointId: positive,
        action: z.enum(["in", "out"]),
        method: z.enum(["ip", "gps"]),
        lat: z.number().min(-90).max(90).optional(),
        lon: z.number().min(-180).max(180).optional(),
      })
      .parse(req.body);
    const date = taipeiDate();
    const yesterday = taipeiDate(new Date(Date.now() - 86400000));
    return db.transaction(async (tx) => {
      await tx.query("SELECT id FROM employees WHERE id=$1 FOR UPDATE", [
        x.employeeId,
      ]);
      const duty = await resolveDuty(tx, x.employeeId, x.date);
      check(
        x.date === date ||
          (x.date === yesterday &&
            x.action === "out" &&
            duty.config.end < duty.config.start),
        "打卡日期不符",
      );
      const [prior] = await tx.query(
        "SELECT id FROM attendance_punches WHERE employee_id=$1 AND work_date=$2 AND action=$3",
        [x.employeeId, x.date, x.action],
      );
      if (prior) return prior;
      check(duty.day === "work", "該日未安排工作，請先確認班表或外勤");
      const [s] = await tx.query<Setting>(
        "SELECT " + columns + " FROM attendance_settings WHERE id=$1",
        [x.pointId],
      );
      check(
        s &&
          s.config.kind === "point" &&
          effective(s, x.date) &&
          duty.config.points.includes(s.id),
        "非授權打卡點",
      );
      check(s.config.methods.includes(x.method), "此打卡點未開啟該方式");
      const peer = req.headers["x-local-attendance-peer"];
      const address =
        !sessionPrincipal(req) && ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.ip) &&
        typeof peer === "string"
          ? peer
          : req.ip;
      const matches =
        x.method === "ip"
          ? Boolean(isIP(address) && networkMatches(address, s.config.networks))
          : x.lat !== undefined &&
            x.lon !== undefined &&
            gpsMatches(s.config, x.lat, x.lon);
      check(matches, "未通過打卡點驗證");
      if (x.action === "out")
        check(
          (
            await tx.query(
              "SELECT id FROM attendance_punches WHERE employee_id=$1 AND work_date=$2 AND action='in'",
              [x.employeeId, x.date],
            )
          ).length,
          "缺少上班紀錄，請先核對",
        );
      const [row] = await tx.query(
        "INSERT INTO attendance_punches(employee_id,duty_id,work_date,action,point_id,method) VALUES($1,$2,$3,$4,$5,$6) RETURNING id",
        [x.employeeId, duty.id, x.date, x.action, s.id, x.method],
      );
      await audit(
        tx,
        principal(req),
        "clock",
        "attendance_punch",
        String(row!.id),
        {},
        { employeeId: x.employeeId, action: x.action, method: x.method },
      );
      return row;
    });
  });
  api.get("/requests", async (req) => {
    const { employeeId, month } = z
      .object({
        employeeId: z.string().optional(),
        month: z
          .string()
          .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
          .optional(),
      })
      .parse(req.query);
    const rows = await db.query<Entry>(
      entryList +
        " WHERE ($1::text IS NULL OR a.employee_id=$1) AND ($2::date IS NULL OR (a.work_date >=$2 AND a.work_date<$2::date+interval '1 month')) AND ($3::text[] IS NULL OR a.employee_id=ANY($3)) ORDER BY a.id DESC",
      [employeeId ?? null, month ? month + "-01" : null, sessionPrincipal(req) ? [principal(req).actor,...scope(req,"attendance.view")!] : null],
    );
    return rows.map(({ rule, duty, ...row }) => row);
  });
  api.get<{ Params: { id: string } }>(
    "/requests/:id/proof",
    async (req, reply) => {
      const id = positive.parse(Number(req.params.id));
      const [file] = await db.query(
        "SELECT p.filename AS name,p.media_type AS type,translate(encode(p.content,'base64'),chr(10),'') AS data FROM attendance_leave_entries a JOIN leave_proofs p ON p.id=a.proof_id WHERE a.id=$1",
        [id],
      );
      if (!file) return reply.code(404).send({ error: "無附件" });
      return reply.header("Cache-Control", "no-store").send(file);
    },
  );
  api.post("/requests", { bodyLimit: 7 * 1024 * 1024 }, async (req) => {
    const x = identity
      .extend({
        proof: proofInput.optional(),
        leaveId: positive,
        memberKey: z.string().max(64).nullish(),
        until: z.iso.date().optional(),
        start: clockTime,
        end: clockTime,
        reason: z.string().trim().min(1).max(500),
      })
      .parse(req.body);
    return db.transaction(async (tx) => {
      await tx.query("SELECT id FROM employees WHERE id=$1 FOR UPDATE", [
        x.employeeId,
      ]);
      const lastDate = x.until ?? x.date;
      const multiple = lastDate !== x.date;
      const first = Date.parse(x.date),
        last = Date.parse(lastDate);
      check(
        last >= first && last - first <= 365 * 86400000,
        "結束日期須在一年內且不得早於起日",
      );
      const proofId = x.proof ? await saveProof(tx, x.proof) : null;
      let firstId: number | undefined;
      for (let tick = first; tick <= last; tick += 86400000) {
        const workDate = new Date(tick).toISOString().slice(0, 10);
        const duty = await resolveDuty(tx, x.employeeId, workDate);
        const member = await applicableLeave(tx, duty, workDate, x.leaveId, x.memberKey);
        const day = duty.day;
        check(day !== "unplanned", "區間內有尚未排班日期");
        if (day !== "work" && lastDate !== x.date) continue;
        check(day === "work", "此日無應出勤時段");
        const rule = member.rule,
          span = leaveInterval(
            duty.config,
            multiple ? duty.config.start : x.start,
            multiple ? duty.config.end : x.end,
          );
        await validateLeave(tx, x.employeeId, workDate, member, span, proofId);
        const [row] = await tx.query(
          `INSERT INTO attendance_leave_entries(employee_id,duty_id,leave_id,work_date,start_min,end_min,minutes,reason,member_key,member_name,member_rule,proof_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12) RETURNING id`,
          [
            x.employeeId,
            duty.id,
            x.leaveId,
            workDate,
            span.from,
            span.to,
            span.minutes,
            x.reason,
            member.key,
            member.key ? member.name : null,
            member.key ? JSON.stringify(rule) : null,
            proofId,
          ],
        );
        await audit(
          tx,
          principal(req),
          "submit",
          "attendance_leave",
          String(row!.id),
          {},
          { employeeId: x.employeeId, date: workDate },
        );
        firstId ??= Number(row!.id);
      }
      check(firstId, "區間內沒有應出勤日");
      return { id: firstId };
    });
  });
  api.post<{ Params: { id: string } }>("/requests/:id/review", async (req) => {
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const { status, reason } = z
      .object({
        status: z.enum(["approved", "rejected", "withdrawn"]),
        reason: z.string().trim().min(1).max(500),
      })
      .parse(req.body);
    return db.transaction(async (tx) => {
      return reviewLeave(tx,id,status,reason,principal(req),owner => !sessionPrincipal(req) || !!scope(req,'attendance.review')?.includes(owner));
    });
  });
  api.get("/payroll-preview", async (req) => {
    const { employeeId, month } = z
      .object({
        employeeId: z.string().min(1),
        month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
      })
      .parse(req.query);
    const [emp] = await db.query(
      'SELECT employment_stage,hire_date::text,probation_end_date::text FROM employees WHERE id=$1',
      [employeeId],
    );
    check(emp, "員工不存在");
    const versions = await db.query<{starts:string;details:Record<string,number|undefined>}>(
      "SELECT starts::text,details FROM salary_versions WHERE employee_id=$1 AND starts<($2::date + interval '1 month') ORDER BY starts",
      [employeeId,month+'-01'])
    const details = versions.at(-1)?.details
    const salaryKey = emp.employment_stage === 'regular' ? 'regularSalary' : 'probationSalary'
    const base = details?.[salaryKey] ?? 0
    const bonus = details?.attendanceBonus ?? 0;
    const data = await db.query<Entry>(
      entryList +
        " WHERE a.employee_id=$1 AND a.status IN ('approved','pending') AND a.work_date BETWEEN $2 AND $3 ORDER BY a.work_date,a.start_min",
      [
        employeeId,
        month.slice(0, 4) + "-01-01",
        month +
          "-" +
          new Date(
            Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0),
          ).getUTCDate(),
      ],
    );
    const approved = data.filter((r) => r.status === "approved");
    const current = approved.filter((r) => r.date.startsWith(month));
    const issues: string[] = [];
    if (!base) issues.push('缺少該薪期生效的薪資版本')
    if (versions.some(v=>v.starts.startsWith(month) && v.starts>month+'-01'))
      issues.push('本期薪資投保有異動，請以正式月薪試算的分段結果核對')
    const overview = await monthlyPunchOverview(db, month, employeeId);
    for (const [day, anomalies] of Object.entries(overview.get(employeeId)?.punchDays ?? {})) {
      if (anomalies.length) issues.push(day + ' ' + anomalies.join('、') + '，出勤薪資待核對');
    }
    if (data.some((r) => r.status === "pending" && r.date.startsWith(month)))
      issues.push("仍有待審假單");
    if ((details?.meal ?? 0) + (details?.travel ?? 0) > 0)
      issues.push("伙食津貼／車資的工資屬性待確認");
    if (String(emp.hire_date).slice(0, 7) > month)
      issues.push("本薪期尚未到職");
    if (
      emp.employment_stage === "regular" &&
      emp.probation_end_date &&
      String(emp.probation_end_date).slice(0, 7) > month
    )
      issues.push("歷史薪期須確認當時任職階段及工資版本");
    if (
      String(emp.hire_date).startsWith(month) ||
      String(emp.probation_end_date ?? "").startsWith(month)
    )
      issues.push("本月到職或轉正，薪資須分段核對");
    if (
      current.some(
        (r) =>
          r.rule.bonus === "manual" ||
          ![
            "personal",
            "care",
            "sick",
            "family",
            "menstrual",
            "custom",
          ].includes(r.rule.category),
      )
    )
      issues.push("有需核對事件資格、工資基礎或全勤條件的假別");
    if (
      current.some((r) => shiftBounds(dutyForDate(r.duty, r.date)).net !== 480)
    )
      issues.push("此預覽採八小時月薪制，其他工時須另核");
    let cumulativeSick = 0,
      sickMinutes = 0;
    for (const row of current.filter((r) => r.rule.category === "sick")) {
      const before = cumulativeSick;
      cumulativeSick += row.minutes;
      if (row.rule.bonus === "proportional") {
        const protectedMinutes = (row.rule.bonusGraceDays ?? 0) * 480;
        sickMinutes +=
          Math.max(0, cumulativeSick - protectedMinutes) -
          Math.max(0, before - protectedMinutes);
      }
    }
    const bonusLoss = Math.min(
      bonus,
      Math.round((bonus * sickMinutes) / (30 * 480)),
    );
    const issued = bonus - bonusLoss;
    const rows = current.map((row) => {
      const before = approved.filter(
        (r) =>
          (r.date < row.date ||
            (r.date === row.date && r.startMin < row.startMin)) &&
          sameQuota(r, row.id, row.rule, row.leaveCode, row.date),
      );
      const used = sumDays(before),
        amount = days(row);
      const paid = paidDays(row.rule, used, amount);
      const dayVersion=versions.filter(v=>v.starts<=row.date).at(-1)?.details
      if (!dayVersion?.[salaryKey]) issues.push(row.date+' 缺少當日生效的薪資版本')
      const dailyBonus = Math.max(0,(dayVersion?.attendanceBonus ?? 0)-bonusLoss)
      return {
        date: row.date,
        name: row.leaveName,
        minutes: row.minutes,
        deduction: (((dayVersion?.[salaryKey] ?? 0) + dailyBonus) / 30) * (amount - paid),
      };
    });
    const deduction = Math.round(rows.reduce((n, r) => n + r.deduction, 0));
    return {
      base,
      bonus,
      bonusLoss,
      issued,
      deduction,
      total: issues.length ? null : base + issued - deduction,
      rows,
      issues,
    };
  });
}

export async function testPoint(db:SqlExecutor,body:unknown){
    const sample = z
      .object({
        id: positive,
        method: z.enum(["ip", "gps", "wifi"]),
        ip: z.union([z.ipv4(), z.ipv6()]).optional(),
        lat: z.number().min(-90).max(90).optional(),
        lon: z.number().min(-180).max(180).optional(),
        ssid: z.string().max(120).optional(),
      })
      .parse(body);
    const [s] = await db.query<Setting>(
      "SELECT " + columns + " FROM attendance_settings WHERE id=$1",
      [sample.id],
    );
    check(
      s?.config.kind === "point" && s.config.methods.includes(sample.method),
      "打卡點未啟用這個方式",
    );
    const p = s.config;
    const passed =
      sample.method === "ip"
        ? !!sample.ip && networkMatches(sample.ip, p.networks)
        : sample.method === "wifi"
          ? !!sample.ssid && p.ssids.includes(sample.ssid)
          : sample.lat !== undefined &&
            sample.lon !== undefined &&
            gpsMatches(p, sample.lat, sample.lon);
    return { passed };
}
