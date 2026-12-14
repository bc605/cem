import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { Database } from "./db.js";
import { check } from "./attendance-rules.js";
import { audit } from "./audit.js";
import { attendanceReaders, sessionPrincipal, scope } from "./access-policy.js";
import { principal } from "./security.js";

const key = z.object({
  employeeId: z.string().min(1).max(32),
  date: z.iso.date(),
});
const header = `w.employee_id AS "employeeId",e.name AS "employeeName",w.work_date::text AS date,w.actor,w.status,w.review_reason AS "reviewReason",
 w.submitted_at AS "submittedAt",w.proxy_reason AS "proxyReason",COALESCE(m.name,'') AS supervisor`;
const source =
  " FROM attendance_work_logs w JOIN employees e ON e.id=w.employee_id LEFT JOIN employees m ON m.id=e.supervisor_id";
export function registerWorkLogs(api: FastifyInstance, db: Database) {
  api.get("/employment-history", async (req) => {
    const { employeeId } = key.pick({ employeeId: true }).partial().parse(req.query);
    return db.query(
      `SELECT ev.id,ev.entity_id AS "employeeId", e.name AS "employeeName",coalesce(ev.effective_date,(ev.occurred_at AT TIME ZONE 'Asia/Taipei')::date)::text AS "effectiveDate",occurred_at AS date,action,actor,reason,before_summary AS before,after_summary AS after FROM audit_events ev JOIN employees e ON e.id=ev.entity_id WHERE entity_type='employee' AND ($1::text IS NULL OR entity_id=$1) AND (action='create' OR (before_summary-'name') IS DISTINCT FROM (after_summary-'name')) UNION ALL SELECT -p.id,p.employee_id,e.name,p.effective_date::text,p.created_at,
          CASE WHEN p.error='' THEN 'scheduled' ELSE 'failed' END,p.actor,
          CASE WHEN p.error='' THEN p.reason ELSE p.reason||'（'||p.error||'）' END,p.before_summary,p.after_summary
          FROM pending_employment_changes p JOIN employees e ON e.id=p.employee_id WHERE ($1::text IS NULL OR p.employee_id=$1)
          ORDER BY date DESC,id DESC`,
      [employeeId ?? null],
    );
  });
  api.get("/work-logs", async (req) => {
    const { month, employeeId } = z
      .object({
        employeeId: z.string().optional(),
        month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
      })
      .parse(req.query);
    return db.query(
      "SELECT " +
        header +
        source +
        " WHERE w.work_date>=($1||'-01')::date AND w.work_date<($1||'-01')::date+interval '1 month' AND ($2::text IS NULL OR w.employee_id=$2) AND ($3::text[] IS NULL OR w.employee_id=ANY($3)) ORDER BY w.work_date DESC,w.employee_id",
      [month, employeeId ?? null, attendanceReaders(req)],
    );
  });
  api.get("/record-day", async (req) => {
    const { employeeId, date } = key.parse(req.query);
    const punches = await db.query<{
      action: string;
      at: string;
      point: string;
      method: string;
    }>(
      `SELECT a.action,a.occurred_at AS at,a.method,coalesce(p.name,'補卡核定') AS point,(SELECT ev.reason FROM audit_events ev WHERE ev.entity_type='attendance_punch' AND ev.entity_id=a.id::text AND ev.action='manual' ORDER BY ev.id DESC LIMIT 1) AS note FROM attendance_punches a LEFT JOIN attendance_settings p ON p.id=a.point_id WHERE a.employee_id=$1 AND a.work_date=$2 ORDER BY a.occurred_at`,
      [employeeId, date],
    );
    const [journal] = punches.some((p) => p.action === "out")
      ? await db.query(
          "SELECT " +
            header +
            `,w.completed,w.issues,w.next_step AS "nextStep",w.attachments,
            (SELECT coalesce(jsonb_agg(jsonb_build_object('id',f.id,'name',f.name,'size',octet_length(f.content)) ORDER BY f.id),'[]')
             FROM work_log_files f WHERE f.employee_id=w.employee_id AND f.work_date=w.work_date) AS files` +
            source +
            " WHERE w.employee_id=$1 AND w.work_date=$2",
          [employeeId, date],
        )
      : [];
    const owner=sessionPrincipal(req);
    if(journal && owner && owner.actor!==employeeId && !scope(req,"attachments.read")?.includes(employeeId)){
      journal.attachments=[]; journal.files=[];
    }
    return { punches, journal: journal ?? null };
  });
  api.get("/work-log-files/:id", async (req, reply) => {
    const { id } = z
      .object({ id: z.coerce.number().int().positive() })
      .parse(req.params);
    const [file] = await db.query<{ name: string; content: Uint8Array }>(
      "SELECT name,content FROM work_log_files WHERE id=$1",
      [id],
    );
    if (!file) return reply.code(404).send({ error: "附件不存在" });
    return reply
      .type("application/octet-stream")
      .header("X-Content-Type-Options", "nosniff")
      .header("Cache-Control", "private, no-store")
      .header(
        "Content-Disposition",
        "attachment; filename*=UTF-8''" +
          encodeURIComponent(file.name).replaceAll("'", "%27"),
      )
      .send(Buffer.from(file.content));
  });
  api.post("/work-logs", { bodyLimit: 36_000_000 }, async (req) => {
    const x = key
      .extend({
        completed: z.string().trim().min(1).max(6000),
        issues: z.string().trim().max(6000),
        nextStep: z.string().trim().max(6000),
        attachments: z.array(z.url({ protocol: /^https?$/ }).max(2000)).max(10),
        files: z
          .array(
            z.object({
              name: z.string().trim().min(1).max(250),
              content: z.base64().min(4).max(34_952_536),
            }),
          )
          .max(10)
          .default([]),
        proxyReason: z.string().trim().min(1).max(500).optional(),
      })
      .parse(req.body);
    check(x.files.length + x.attachments.length <= 10, "每篇最多 10 個附件");
    check(
      x.files.reduce(
        (total, f) => total + Buffer.from(f.content, "base64").length,
        0,
      ) <=
        25 * 1024 * 1024,
      "上傳檔案合計上限為 25 MiB",
    );
    const actor = principal(req);
    check(
      x.proxyReason ||
        x.employeeId === (sessionPrincipal(req)?.actor ?? (process.env.DEV_EMPLOYEE_ID || "DEMO_HR")),
      "代填請註明原因",
    );
    return db.transaction(async (tx) => {
      const [employee] = await tx.query<{ name: string }>(
        "SELECT name FROM employees WHERE id=$1 FOR UPDATE",
        [x.employeeId],
      );
      check(employee, "員工不存在");
      const [out] = await tx.query(
        "SELECT id FROM attendance_punches WHERE employee_id=$1 AND work_date=$2 AND action='out'",
        [x.employeeId, x.date],
      );
      check(out, "員工當日尚未打下班卡");
      const [log] = await tx.query(
        `INSERT INTO attendance_work_logs(employee_id,work_date,completed,issues,next_step,attachments,actor,proxy_reason) VALUES($1,$2,$3,$4,$5,$6::jsonb,$7,$8) ON CONFLICT (employee_id,work_date) DO UPDATE SET completed=excluded.completed,issues=excluded.issues,next_step=excluded.next_step,attachments=excluded.attachments,actor=excluded.actor,proxy_reason=excluded.proxy_reason,submitted_at=now(),status='submitted',review_reason='' WHERE attendance_work_logs.status='returned' RETURNING employee_id`,
        [
          x.employeeId,
          x.date,
          x.completed,
          x.issues,
          x.nextStep,
          JSON.stringify(x.attachments),
          x.proxyReason ? actor.actor : employee.name,
          x.proxyReason ?? "",
        ],
      );
      check(log, "該員工當日工作日誌已提交");
      const [existing]=await tx.query<{count:number;bytes:number}>('SELECT count(*)::int AS count,coalesce(sum(octet_length(content)),0)::int AS bytes FROM work_log_files WHERE employee_id=$1 AND work_date=$2',[x.employeeId,x.date]);
      check(existing!.count+x.files.length+x.attachments.length<=10,'每篇最多 10 個附件');
      check(existing!.bytes+x.files.reduce((sum,f)=>sum+Buffer.from(f.content,'base64').length,0)<=25*1024*1024,'上傳檔案合計上限為 25 MiB');
      for (const file of x.files) {
        await tx.query(
          "INSERT INTO work_log_files(employee_id,work_date,name,content) VALUES($1,$2,$3,decode($4,'base64'))",
          [x.employeeId, x.date, file.name, file.content],
        );
      }
      await audit(
        tx,
        actor,
        "submit",
        "work_log",
        x.employeeId + "/" + x.date,
        {},
        { employeeId: x.employeeId, date: x.date },
        x.proxyReason ?? "",
      );
      return { ok: true };
    });
  });
}
