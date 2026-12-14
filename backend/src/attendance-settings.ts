import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Database, SqlExecutor } from "./db.js";
import { audit } from "./audit.js";
import { principal } from "./security.js";
import { ApiError, sendError } from "./errors.js";
import { insertWithGeneratedCode } from "./generated-code.js";
import {
  storageKind,
  settingSchema,
  validateSetting,
  check,
  type Setting,
} from "./attendance-rules.js";
import { registerAttendanceWork } from "./attendance-work.js";

import { columns, effective } from "./attendance-rules.js";
export const assignments =
  'SELECT a.id,a.employee_id AS "employeeId",e.name AS "employeeName",a.duty_id AS "dutyId",a.starts::text,a.ends::text FROM attendance_assignments a JOIN employees e ON e.id=a.employee_id';

async function load(tx: SqlExecutor, id: number) {
  const [s] = await tx.query<Setting>(
    "SELECT " + columns + " FROM attendance_settings WHERE id=$1 FOR UPDATE",
    [id],
  );
  if (!s) throw new ApiError(404, "設定不存在");
  return s;
}
async function checkDefinitions(
  tx: SqlExecutor,
  config: Setting["config"],
  previous?: Setting,
  publishing = false,
) {
  if (config.kind !== "leaveGroup") return;
  const ids = config.members
    .map((m) => m.definitionId)
    .filter((id): id is number => id !== undefined);
  const definitions = await tx.query<Setting>(
    "SELECT " +
      columns +
      " FROM attendance_settings WHERE id=ANY($1::int[]) ORDER BY id FOR SHARE",
    [ids],
  );
  for (const m of config.members) {
    const old =
      previous?.config.kind === "leaveGroup" &&
      previous.config.members.find((v) => v.key === m.key);
    if (
      !m.definitionId &&
      old &&
      !old.definitionId &&
      old.rule.category === m.rule.category
    )
      continue;
    const d = definitions.find((row) => row.id === m.definitionId);
    check(
      d?.config.kind === "leave" &&
        d.code === m.key &&
        d.config.category === m.rule.category &&
        (d.status === "published" || (!publishing && old && old.definitionId === d.id)),
      "請選擇已發布且對應的假別版本",
    );
  }
}
const idInput = z.coerce.number().int().positive();
type Target = { Params: { id: string } };
export function registerAttendance(app: FastifyInstance, db: Database) {
  app.register(
    async (api) => {
      api.addHook("preHandler", async (req) => {
        principal(req);
      });
      api.setErrorHandler((e, req, reply) => {
        if (e instanceof z.ZodError)
          return reply.code(422).send({
            error: e.issues
              .map((x) => x.path.join(".") + " " + x.message)
              .join("、"),
          });
        return sendError(reply, e);
      });
      api.get("/settings", async () =>
        db.query(
          "SELECT " +
            columns +
            `,(SELECT count(DISTINCT a.employee_id)::int FROM attendance_assignments a JOIN employees e ON e.id=a.employee_id
            WHERE a.duty_id=s.id AND e.status='active' AND a.starts <= p.today AND (a.ends IS NULL OR a.ends>=p.today)
            AND s.status='published' AND s.starts<=p.today AND (s.ends IS NULL OR s.ends>=p.today)) AS "appliedCount"
            FROM attendance_settings s CROSS JOIN (SELECT (now() AT TIME ZONE 'Asia/Taipei')::date AS today) p ORDER BY s.id DESC`,
        ),
      );
      api.post("/settings", async (req, reply) => {
        return reply.code(201).send(await db.transaction(tx=>createSetting(tx,principal(req),req.body)));
      });
      api.put<Target>("/settings/:id", async (req) => {
        return db.transaction(tx=>editSetting(tx,principal(req),idInput.parse(req.params.id),req.body));
      });
      api.post<Target>("/settings/:id/status", async (req) => {
        return db.transaction(tx=>changeSettingStatus(tx,principal(req),idInput.parse(req.params.id),req.body));
      });
      api.get("/assignments", async (req) => {
        const { employeeId } = z
          .object({ employeeId: z.string().min(1).optional() })
          .parse(req.query);
        return db.query(
          assignments +
            (employeeId ? " WHERE a.employee_id=$1" : "") +
            " ORDER BY a.starts DESC,a.id DESC",
          employeeId ? [employeeId] : [],
        );
      });
      api.post("/assignments", async (req) => {
        const input = z
          .object({
            employeeId: z.string().min(1),
            dutyId: idInput,
            starts: z.iso.date(),
            ends: z.iso.date().nullable(),
          })
          .parse(req.body);
        return db.transaction(async (tx) => {
          const duty = await load(tx, input.dutyId);
          check(
            duty.config.kind === "duty" &&
              effective(duty, input.starts) &&
              (!duty.ends || (input.ends && input.ends <= duty.ends)),
            "指派期間超出有效值班版本",
          );
          check(!input.ends || input.ends >= input.starts, "指派結束日不正確");
          const emp = await tx.query(
            "SELECT id FROM employees WHERE id=$1 AND status='active' AND hire_date<=$2 FOR UPDATE",
            [input.employeeId, input.starts],
          );
          check(emp.length, "此員工於指派起日無可用在職身分");
          const conflicts = await tx.query(
            "SELECT id FROM attendance_assignments WHERE employee_id=$1 AND daterange(starts,ends,'[]') && daterange($2::date,$3::date,'[]')",
            [input.employeeId, input.starts, input.ends],
          );
          check(!conflicts.length, "員工於該期間已有值班指派");
          const [row] = await tx.query(
            "INSERT INTO attendance_assignments(employee_id,duty_id,starts,ends) VALUES($1,$2,$3,$4) RETURNING id",
            [input.employeeId, input.dutyId, input.starts, input.ends],
          );
          await audit(
            tx,
            principal(req),
            "assign",
            "attendance_assignment",
            String(row!.id),
            {},
            { ...input },
          );
          return row;
        });
      });
      api.patch<Target>("/assignments/:id", async (req) => {
        const id = idInput.parse(req.params.id);
        const { ends } = z.object({ ends: z.iso.date() }).parse(req.body);
        return db.transaction(async (tx) => {
          const [a] = await tx.query(
            "SELECT employee_id,duty_id,starts::text,ends::text FROM attendance_assignments WHERE id=$1 FOR UPDATE",
            [id],
          );
          check(a, "找不到指派");
          await tx.query("SELECT id FROM employees WHERE id=$1 FOR UPDATE", [
            a.employee_id,
          ]);
          check(
            ends >= String(a.starts) && (!a.ends || ends <= String(a.ends)),
            "結束日期須在原指派期間內",
          );
          const conflicts = await tx.query(
            `SELECT id FROM attendance_punches WHERE employee_id=$1 AND duty_id=$2 AND work_date>$3 UNION ALL
          SELECT id FROM attendance_leave_entries WHERE employee_id=$1 AND duty_id=$2 AND work_date>$3 AND status IN ('pending','approved') LIMIT 1`,
            [a.employee_id, a.duty_id, ends],
          );
          check(!conflicts.length, "結束日後已有出勤或請假，請先核對");
          await tx.query(
            "UPDATE attendance_assignments SET ends=$2 WHERE id=$1",
            [id, ends],
          );
          await audit(
            tx,
            principal(req),
            "end",
            "attendance_assignment",
            String(id),
            { ends: a.ends },
            { ends, employeeId: a.employee_id }, "", ends,
          );
          return { id };
        });
      });
      registerAttendanceWork(api, db);
    },
    { prefix: "/api/v1/attendance" },
  );
}

export async function createSetting(
  tx: SqlExecutor,
  actor: ReturnType<typeof principal>,
  body: unknown,
  reason = "",
) {
  const input = settingSchema.extend({ sourceId: idInput.optional() }).parse(body);
  if (input.config.kind === "duty") {
    input.config.points = [];
    input.config.leaves = [];
  }
  validateSetting(input, false);

  const params = [
    storageKind(input.config),
    input.name,
    input.starts,
    input.ends,
    JSON.stringify(input.config),
  ];
  const insert =
    "INSERT INTO attendance_settings(kind,name,starts,ends,config,code,version) VALUES($1,$2,$3,$4,$5::jsonb,$6,$7)";
  let row;
  if (input.sourceId) {
    const source = await load(tx, input.sourceId);
    check(source.config.kind === input.config.kind, "新版的種類不符");
    await checkDefinitions(tx, input.config, source);
    const [latest] = await tx.query(
      "SELECT max(version)::int AS v FROM attendance_settings WHERE code=$1",
      [source.code],
    );
    check(source.version === latest?.v, "已有更新版本，請重新載入");
    [row] = await tx.query(insert + " RETURNING " + columns, [
      ...params,
      source.code,
      source.version + 1,
    ]);
  } else {
    await checkDefinitions(tx, input.config);
    row = await insertWithGeneratedCode((code) =>
      tx.query(insert + " ON CONFLICT(code,version) DO NOTHING RETURNING " + columns, [
        ...params,
        code,
        1,
      ]),
    );
  }
  await audit(tx, actor, "create", "attendance_setting", String(row!.id), {}, { ...input }, reason);
  return row;
}

export async function editSetting(
  tx: SqlExecutor,
  actor: ReturnType<typeof principal>,
  id: number,
  body: unknown,
  reason = "",
) {
  const input = settingSchema.extend({ revision: idInput }).parse(body);
  if (input.config.kind === "duty") {
    input.config.points = [];
    input.config.leaves = [];
  }
  validateSetting(input, false);

  const before = await load(tx, id);
  check(
    before.status === "draft" && before.revision === input.revision,
    "草稿已變更或已發布，請重新載入",
  );
  check(before.config.kind === input.config.kind, "設定種類不能變更");
  await checkDefinitions(tx, input.config, before);
  const [row] = await tx.query(
    "UPDATE attendance_settings SET name=$2,starts=$3,ends=$4,config=$5::jsonb,revision=revision+1 WHERE id=$1 RETURNING " +
      columns,
    [id, input.name, input.starts, input.ends, JSON.stringify(input.config)],
  );
  await audit(tx, actor, "edit", "attendance_setting", String(id), before, row!, reason);
  return row;
}

export async function changeSettingStatus(
  tx: SqlExecutor,
  actor: ReturnType<typeof principal>,
  id: number,
  body: unknown,
  reason = "",
) {
  const input = z
    .object({
      status: z.enum(["published", "retired"]),
      revision: idInput,
    })
    .parse(body);

  const s = await load(tx, id);
  check(s.revision === input.revision, "版本已變更，請重新載入");
  if (input.status === "published") {
    check(s.status === "draft", "僅草稿可發布");
    validateSetting(s, true);
    await checkDefinitions(tx, s.config, s, true);
  } else {
    check(s.status !== "retired", "版本已停用");
    const used = await tx.query(
      `WITH clock AS (SELECT (now() AT TIME ZONE 'Asia/Taipei')::date AS today),
              current_access AS (
                SELECT DISTINCT ON (a.employee_id) a.points,a.leaves FROM employee_attendance_access a
                JOIN employees e ON e.id=a.employee_id CROSS JOIN clock
                WHERE e.status<>'departed' AND a.starts<=today AND coalesce($2::date,'infinity'::date)>=today
                ORDER BY a.employee_id,a.inherited,a.starts DESC)
              SELECT 1 FROM attendance_assignments a JOIN employees e ON e.id=a.employee_id CROSS JOIN clock
                WHERE a.duty_id=$1 AND e.status<>'departed' AND least(a.ends,$2::date,'infinity'::date)>=today
              UNION ALL SELECT 1 FROM current_access WHERE $1=ANY(points) OR $1=ANY(leaves)
              UNION ALL SELECT 1 FROM employee_attendance_access a JOIN employees e ON e.id=a.employee_id CROSS JOIN clock
                WHERE e.status<>'departed' AND a.starts>today AND a.starts<=coalesce($2::date,'infinity'::date) AND ($1=ANY(points) OR $1=ANY(leaves))
              UNION ALL SELECT 1 FROM attendance_settings g,clock WHERE g.status='published' AND coalesce(g.ends,'infinity'::date)>=today AND EXISTS
               (SELECT 1 FROM jsonb_array_elements(g.config->'members') m WHERE m->>'definitionId'=($1::int)::text) LIMIT 1`,
      [id, s.ends],
    );
    check(!used.length, "版本仍被已發布制度或人員指派引用");
  }
  const [row] = await tx.query(
    "UPDATE attendance_settings SET status=$2,retired_on=CASE WHEN $2='retired' AND status='published' THEN (now() AT TIME ZONE 'Asia/Taipei')::date END,revision=revision+1 WHERE id=$1 RETURNING " +
      columns,
    [id, input.status],
  );
  await audit(
    tx,
    actor,
    input.status,
    "attendance_setting",
    String(id),
    { status: s.status },
    { status: input.status },
    reason,
  );
  return row;
}
