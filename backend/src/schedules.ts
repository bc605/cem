import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Database, SqlExecutor } from "./db.js";
import { check, type Duty } from "./attendance-rules.js";
import { scope } from "./access-policy.js";
import { principal } from "./security.js";
import { audit } from "./audit.js";
import { taipeiDate } from "./probation.js";

type Schedule = {
  id: number;
  employeeId: string;
  dutyId: number;
  date: string;
  kind: "work" | "rest";
  status: string;
};
const select = `SELECT s.id,s.employee_id AS "employeeId",e.name AS "employeeName",s.work_date::text AS date,
  s.duty_id AS "dutyId",d.name AS "dutyName",s.kind,s.status,s.reason,s.opinion
  FROM employee_schedule_days s JOIN employees e ON e.id=s.employee_id JOIN attendance_settings d ON d.id=s.duty_id`;

async function checkDay(
  tx: SqlExecutor,
  employeeId: string,
  date: string,
  kind: string,
) {
  const [employee] = await tx.query(
    "SELECT id FROM employees WHERE id=$1 AND status='active' AND hire_date<=$2 FOR UPDATE",
    [employeeId, date],
  );
  check(employee, "當日須有在職員工");
  const [duty] = await tx.query<{ id: number; config: Duty }>(
    `SELECT d.id,d.config FROM attendance_assignments a
    JOIN attendance_settings d ON d.id=a.duty_id WHERE a.employee_id=$1 AND d.status='published'
    AND $2::date BETWEEN greatest(a.starts,d.starts) AND least(a.ends,d.ends,'infinity'::date) FOR SHARE`,
    [employeeId, date],
  );
  check(
    duty && duty.config.mode === "scheduled",
    "該日期須有已發布的排班制指派",
  );
  check(date >= taipeiDate(), "只能安排今天以後的班表");
  const conflicts = await tx.query(
    `SELECT 1 FROM attendance_punches WHERE employee_id=$1 AND work_date=$2
    UNION ALL SELECT 1 FROM attendance_leave_entries WHERE employee_id=$1 AND work_date=$2 AND status IN ('approved','pending') LIMIT 1`,
    [employeeId, date],
  );
  check(!conflicts.length, "當日已有打卡或請假紀錄");
  if (kind === "work" && duty.config.options?.holidayRest) {
    const rule = duty.config.dates.find((d) => d.date === date);
    if (!rule?.overrideHoliday && duty.config.options.calendarSource === "TW") {
      const [calendar] = await tx.query<{ holidays: Record<string, string> }>(
        "SELECT holidays FROM attendance_holiday_calendars WHERE year=$1",
        [Number(date.slice(0, 4))],
      );
      check(calendar, "當年度國定假日尚未取得");
      check(!calendar.holidays[date], "國定假日須先在制度中設定調移");
    } else if (!rule?.overrideHoliday)
      check(!duty.config.options.holidays.includes(date), "該日期為國定假日");
  }
  return duty.id;
}

export function registerSchedules(api: FastifyInstance, db: Database) {
  api.get("/schedule-days", async (req) => {
    const q = z
      .object({
        month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
        kind: z.enum(["work", "rest"]).optional(),
      })
      .parse(req.query);
    return db.query(
      select +
        " WHERE s.work_date>=($1||'-01')::date AND s.work_date<($1||'-01')::date+interval '1 month' AND ($2::text IS NULL OR s.kind=$2) AND ($3::text[] IS NULL OR e.id=ANY($3)) ORDER BY s.work_date,e.id,s.id",
      [q.month, q.kind ?? null,scope(req,"attendance.view")],
    );
  });
  api.post("/schedule-days", async (req) => {
    return db.transaction(tx=>createScheduleDays(tx,principal(req),req.body));
  });
  api.post("/schedule-days/decision", async (req) => {
    const x = z
      .object({
        ids: z.array(z.number().int().positive()).min(1).max(2000),
        action: z.enum(["publish", "approve", "reject", "remove"]),
        opinion: z.string().trim().max(500).default(""),
      })
      .parse(req.body);
    if (x.action === "approve" || x.action === "reject")
      check(x.opinion, "請填寫審核意見");
    return db.transaction(async (tx) => {
      return decideSchedule(tx,x,principal(req));
    });
  });
}

export async function decideSchedule(tx:SqlExecutor,x:{ids:number[];action:'approve'|'reject'|'publish'|'remove';opinion:string},actor:ReturnType<typeof principal>){
      const ids = [...new Set(x.ids)];
      const rows = await tx.query<Schedule>(
        select +
          " WHERE s.id=ANY($1::int[]) ORDER BY e.id,s.work_date FOR UPDATE OF s",
        [ids],
      );
      check(rows.length === ids.length, "班表已變更，請重新整理");
      for (const r of rows) {
        const reviewing = x.action === "approve" || x.action === "reject";
        const required = reviewing ? "pending" : x.action === "publish" && r.kind === "rest" ? "approved" : "draft";
        check(r.status === required, "這筆紀錄已處理或尚未核准");
        if (x.action === "publish" || x.action === "approve")
          check(
            (await checkDay(tx, r.employeeId, r.date, r.kind)) === r.dutyId,
            "值班制度已變更",
          );
        if (x.action === "publish") {
          const previous = await tx.query<{id:number}>("UPDATE employee_schedule_days SET status='superseded' WHERE employee_id=$1 AND work_date=$2 AND status='published' RETURNING id",[r.employeeId,r.date]);
          for(const old of previous) await audit(tx,actor,"supersede","schedule_day",String(old.id),{status:"published"},{status:"superseded",replacement:r.id});
        }
        if (x.action === "remove")
          await tx.query("DELETE FROM employee_schedule_days WHERE id=$1", [
            r.id,
          ]);
        else
          await tx.query(
            "UPDATE employee_schedule_days SET status=$2,opinion=CASE WHEN $2 IN ('approved','rejected') THEN $3 ELSE opinion END WHERE id=$1",
            [r.id, x.action === "approve" ? "approved" : x.action === "reject" ? "rejected" : "published", x.opinion],
          );
        await audit(
          tx,
          actor,
          x.action,
          "schedule_day",
          String(r.id),
          { status: r.status },
          { date: r.date, employeeId: r.employeeId, status: {publish:"published",approve:"approved",reject:"rejected",remove:"removed"}[x.action] },
          x.opinion,
        );
      }
      return { ok: true };
}

export function scheduledDuty(
  duty: Duty,
  date: string,
  kind: "work" | "rest" | null,
): Duty {
  if (!kind) return duty;
  const original = duty.dates.find((d) => d.date === date);
  return {
    ...duty,
    dates: [
      ...duty.dates.filter((d) => d.date !== date),
      { ...original, date, type: kind },
    ],
  };
}

export async function createScheduleDays(
  tx: SqlExecutor,
  actor: ReturnType<typeof principal>,
  body: unknown,
) {
  const x = z
    .object({
      employeeId: z.string().min(1),
      dates: z.array(z.iso.date()).min(1).max(31),
      kind: z.enum(["work", "rest"]),
      reason: z.string().trim().max(500).default(""),
    })
    .parse(body);
  const dates = [...new Set(x.dates)].sort();
  if (x.kind === "rest") {
    check(x.reason, "請填寫排休原因");
    const next = new Date(taipeiDate().slice(0, 7) + "-01T00:00:00Z");
    next.setUTCMonth(next.getUTCMonth() + 1);
    check(
      dates.every((d) => d.startsWith(next.toISOString().slice(0, 7))),
      "排休申請限下個月",
    );
  }

  for (const date of dates) {
    const duty = await checkDay(tx, x.employeeId, date, x.kind);
    const [current] = await tx.query(
      "SELECT kind FROM employee_schedule_days WHERE employee_id=$1 AND work_date=$2 AND status='published'",
      [x.employeeId, date],
    );
    check(current?.kind !== x.kind, "當日已發布相同班別");
    const [row] = await tx.query(
      "INSERT INTO employee_schedule_days(employee_id,duty_id,work_date,kind,status,reason) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id",
      [x.employeeId, duty, date, x.kind, x.kind === "work" ? "draft" : "pending", x.reason],
    );
    check(row, date + " 已有排班或排休");
    await audit(
      tx,
      actor,
      "create",
      "schedule_day",
      String(row.id),
      {},
      { employeeId: x.employeeId, date, kind: x.kind },
      x.reason,
    );
  }
  return { ok: true };
}
