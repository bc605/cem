import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  annualConfig,
  standardAnnual,
  type AnnualConfig,
} from "./annual-entitlement.js";
import type { Database, SqlExecutor } from "./db.js";
import { audit } from "./audit.js";
import { principal } from "./security.js";
import {
  check,
  effective,
  leaveMembers,
  type Setting,
  columns,
} from "./attendance-rules.js";
import { dutyAt, setDutyAt } from './employee-duty.js'
const identity = z.object({
  employeeId: z.string().min(1).max(32),
  date: z.iso.date(),
});
export async function employeeAnnual(
  tx: SqlExecutor,
  employeeId: string,
  date: string,
) {
  const [row] = await tx.query<{ hire: string; config: AnnualConfig | null }>(
    `SELECT e.hire_date::text AS hire,(SELECT r.config FROM employee_annual_rules a LEFT JOIN annual_rules r ON r.id=a.rule_id WHERE a.employee_id=e.id AND a.starts<=$2 ORDER BY a.inherited,a.starts DESC LIMIT 1) AS config FROM employees e WHERE e.id=$1`,
    [employeeId, date],
  );
  check(row, "人員不存在");
  return { hire: row.hire, config: row.config ?? standardAnnual };
}
export async function employeeAccess(
  tx: SqlExecutor,
  id: string,
  date: string,
) {
  const [access] = await tx.query<{
    points: number[];
    leaves: number[];
    starts: string;
    remote:boolean; remoteUntil:string|null; revision: number;
  }>(
    "SELECT points,leaves,starts::text,revision,remote,remote_until::text AS \"remoteUntil\" FROM employee_attendance_access WHERE employee_id=$1 AND starts<=$2 ORDER BY inherited,starts DESC LIMIT 1",
    [id, date],
  );
  return access ?? { points: [], leaves: [], remote:false,remoteUntil:null, starts: null, revision: 0 };
}
export async function annualAt(tx: SqlExecutor, employee: string, date: string) {
  const [rule] = await tx.query<{ id: number | null }>(
    'SELECT rule_id AS id FROM employee_annual_rules WHERE employee_id=$1 AND starts<=$2 ORDER BY inherited,starts DESC LIMIT 1',
    [employee,date])
  return rule?.id ?? null
}
export function annualPolicies(api: FastifyInstance, db: Database) {
  api.get("/annual-policies", async () => ({
    rules: await db.query(
      "SELECT id,name,starts::text,config,revision FROM annual_rules ORDER BY starts DESC,name,id",
    ),
  }));
  api.post("/annual-policies", async (req) => {
    return db.transaction(tx=>saveAnnualRule(tx,principal(req),req.body));
  });
  api.get("/employee-access", async (req) => {
    const { employeeId, date } = identity.parse(req.query);
    const access = await employeeAccess(db, employeeId, date);
    return { ...access, annualId: await annualAt(db, employeeId, date), duty: await dutyAt(db, employeeId, date) };
  });
  api.get("/employee-access/history", async req => {
    const {employeeId} = identity.pick({employeeId:true}).parse(req.query)
    return accessHistory(db,employeeId)
  })
  api.post("/employee-access", async (req) => {
    return db.transaction(tx=>saveEmployeeAccess(tx,principal(req),req.body));
  });
}

export async function saveAnnualRule(
  tx: SqlExecutor,
  actor: ReturnType<typeof principal>,
  body: unknown,
  reason = "",
  company: number | null = null,
  department: number | null = null,
) {
  const x = z
    .object({
      id: z.number().int().positive().optional(),
      name: z.string().trim().min(1).max(160),
      starts: z.iso.date(),
      config: annualConfig,
      revision: z.number().int().positive().optional(),
    })
    .parse(body);

  const params = [x.name, x.starts, JSON.stringify(x.config)];
  if (x.id) {
    const [old] = await tx.query<{
      config: AnnualConfig;
      revision: number;
    }>("SELECT config,revision FROM annual_rules WHERE id=$1 FOR UPDATE", [x.id]);
    check(old?.revision === x.revision && old, "版本已變更");
    const assigned = await tx.query(
      "SELECT 1 FROM employee_annual_rules WHERE rule_id=$1 LIMIT 1",
      [x.id],
    );
    check(!assigned.length, "規則已有指派，請新增版本");
    await tx.query(
      "UPDATE annual_rules SET name=$1,starts=$2,config=$3::jsonb,revision=revision+1 WHERE id=$4",
      [...params, x.id],
    );
    await audit(tx, actor, "update", "annual_policy", String(x.id), old.config, x.config, reason);
    return { id: x.id };
  }
  const [row] = await tx.query<{ id: number }>(
    "INSERT INTO annual_rules(name,starts,config,company_id,department_id) VALUES($1,$2,$3::jsonb,$4,$5) ON CONFLICT DO NOTHING RETURNING id",
    [...params, company, department],
  );
  check(row, "名稱與生效日重複");
  await audit(tx, actor, "create", "annual_policy", String(row.id), {}, x.config, reason);
  return row;
}

export async function saveEmployeeAccess(
  tx: SqlExecutor,
  actor: ReturnType<typeof principal>,
  body: unknown,
  reason = "",
) {
  const ids = z.array(z.number().int().positive()).max(200);
  const x = identity
    .extend({
      remote:z.boolean().default(false),remoteUntil:z.iso.date().nullable().optional(),points: ids,
      leaves: ids,
      annualId: z.number().int().positive().nullable(),
      revision: z.number().int().nonnegative(),
      previousStart: z.iso.date().nullable(),
      dutyId: z.number().int().positive().nullable().optional(),
      dutyEnds: z.iso.date().nullable().optional(),
      previousDuty: z
        .object({
          id: z.number(),
          dutyId: z.number(),
          starts: z.iso.date(),
          ends: z.iso.date().nullable(),
        })
        .nullable()
        .optional(),
    })
    .parse(body);

  const [employee] = await tx.query(
    "SELECT id,status,hire_date::text AS hire FROM employees WHERE id=$1 FOR UPDATE",
    [x.employeeId],
  );
  check(employee, "人員不存在");
  check(!x.remoteUntil || (x.remote && x.remoteUntil>=x.date),'遠端迄日不可早於生效日');
  const old = await employeeAccess(tx, x.employeeId, x.date);
  check(old.starts === x.previousStart && old.revision === x.revision, "指派已更新，請重新載入");
  const priorAnnual = await annualAt(tx, x.employeeId, x.date);
  const priorDuty = await dutyAt(tx, x.employeeId, x.date);
  let dutyEnds = priorDuty?.ends ?? null;
  if (x.dutyId !== undefined) {
    check(
      employee.status === "active" && String(employee.hire) <= x.date,
      "生效日須在員工到職後且員工須在職",
    );
    check(
      x.previousDuty !== undefined &&
        (x.previousDuty?.id ?? null) === (priorDuty?.id ?? null) &&
        x.previousDuty?.ends === priorDuty?.ends &&
        x.previousDuty?.dutyId === priorDuty?.dutyId,
      "值班指派已更新，請重新載入",
    );
  }
  const selected = await tx.query<Setting>(
    "SELECT " + columns + " FROM attendance_settings WHERE id=ANY($1::int[]) ORDER BY id FOR SHARE",
    [[...x.points, ...x.leaves]],
  );
  check(
    selected.length === x.points.length + x.leaves.length &&
      selected.every(
        (s) =>
          effective(s, x.date) &&
          (x.points.includes(s.id) ? s.config.kind === "point" : s.config.kind === "leaveGroup"),
      ),
    "請選擇生效中的打卡點與假別群組",
  );
  const categories = selected
    .flatMap(leaveMembers)
    .map((m) => m.rule.category)
    .filter((c) => c !== "custom");
  check(new Set(categories).size === categories.length, "所選群組的假別重複");
  if (x.annualId) {
    const [rule] = await tx.query(
      "SELECT id FROM annual_rules WHERE id=$1 AND starts<=$2 FOR SHARE",
      [x.annualId, x.date],
    );
    check(rule, "特休規則尚未生效");
  }
  const removedPoints = old.points.filter((id) => !x.points.includes(id));
  const removedLeaves = old.leaves.filter((id) => !x.leaves.includes(id));
  if (removedPoints.length || removedLeaves.length || priorAnnual !== x.annualId) {
    const used = await tx.query(
      `WITH boundary AS (SELECT coalesce(min(starts),'infinity'::date) AS next
          FROM employee_attendance_access WHERE employee_id=$1 AND starts>$2 AND NOT inherited)
          SELECT 1 FROM attendance_punches,boundary WHERE employee_id=$1 AND work_date>=$2 AND work_date<next AND point_id=ANY($3::int[])
          UNION ALL SELECT 1 FROM attendance_leave_entries a JOIN attendance_settings s ON a.leave_id=s.id,boundary
          WHERE employee_id=$1 AND work_date>=$2 AND work_date<next AND a.status IN ('pending','approved') AND
          (leave_id=ANY($4::int[]) OR ($5 AND coalesce(a.member_rule,s.config)->>'category'='annual')) LIMIT 1`,
      [x.employeeId, x.date, removedPoints, removedLeaves, priorAnnual !== x.annualId],
    );
    check(!used.length, "異動期間已有使用原設定的打卡或請假，請核對後選擇生效日");
  }
  if (x.dutyId !== undefined)
    dutyEnds = await setDutyAt(tx, x.employeeId, x.date, priorDuty, x.dutyId, x.dutyEnds ?? null);
  await tx.query(
    "INSERT INTO employee_attendance_access(employee_id,starts,points,leaves,remote,remote_until) VALUES($1,$2,$3::int[],$4::int[],$5,$6) ON CONFLICT(employee_id,starts) DO UPDATE SET inherited=false,remote=excluded.remote,remote_until=excluded.remote_until,points=excluded.points,leaves=excluded.leaves,revision=employee_attendance_access.revision+1",
    [x.employeeId, x.date, x.points, x.leaves,x.remote,x.remoteUntil??null],
  );
  await tx.query(
    "INSERT INTO employee_annual_rules(employee_id,starts,rule_id) VALUES($1,$2,$3) ON CONFLICT(employee_id,starts) DO UPDATE SET inherited=false,rule_id=excluded.rule_id",
    [x.employeeId, x.date, x.annualId],
  );
  await audit(
    tx,
    actor,
    "assign",
    "employee_attendance",
    x.employeeId,
    {
      ...old,
      annualId: priorAnnual,
      dutyId: priorDuty?.dutyId ?? null,
      dutyEnds: priorDuty?.ends ?? null,
    },
    {
      starts: x.date,
      remote:x.remote,remoteUntil:x.remoteUntil??null,points: x.points,
      leaves: x.leaves,
      annualId: x.annualId,
      ...(x.dutyId === undefined ? {} : { dutyId: x.dutyId, dutyEnds }),
    },
    reason,
    x.date,
  );
  return { ok: true };
}

export function accessHistory(db: SqlExecutor, employeeId: string) {
  return db.query(
    `SELECT * FROM (SELECT e.id, e.occurred_at AS at, e.actor, e.action, e.entity_type AS type,
      coalesce(e.effective_date::text,e.after_summary->>'starts',e.after_summary->>'ends') AS date,
      e.before_summary AS before,e.after_summary AS after,e.reason
      FROM audit_events e WHERE (e.entity_type='employee_attendance' AND e.entity_id=$1)
        OR (e.entity_type='attendance_assignment' AND (e.after_summary->>'employeeId'=$1 OR EXISTS (
          SELECT 1 FROM audit_events a WHERE a.entity_type=e.entity_type AND a.entity_id=e.entity_id AND a.after_summary->>'employeeId'=$1)))
      UNION ALL SELECT -a.id,NULL,'—','assign','attendance_assignment',a.starts::text,'{}'::jsonb,
        jsonb_build_object('dutyId',a.duty_id,'ends',a.ends),'' AS reason
        FROM attendance_assignments a WHERE a.employee_id=$1 AND NOT EXISTS(
          SELECT 1 FROM audit_events e WHERE (e.entity_type='attendance_assignment' AND e.entity_id=a.id::text AND e.action='assign')
            OR (e.entity_type='employee_attendance' AND e.entity_id=a.employee_id AND e.effective_date=a.starts AND e.after_summary ? 'dutyId'))
      ) events ORDER BY at DESC NULLS LAST,date DESC,id DESC`,
    [employeeId],
  );
}
