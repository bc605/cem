import assert from "node:assert/strict";
import { test } from "node:test";
import { openDatabase } from "../src/db.js";
import { buildApp } from "../src/app.js";
import { migrate } from "../src/migrate.js";
import { seedCoreDemo } from "../src/seed-core-demo.js";
import { taipeiDate } from "../src/probation.js";
import {
  dayKind,
  flexDuty,
  validateSetting,
  leaveInterval,
  shiftBounds,
  type Duty,
} from "../src/attendance-rules.js";

import { annualPeriod, standardAnnual } from "../src/annual-entitlement.js";
import { assessPunchDay } from "../src/punch-overview.js";
const lateMinutes = (
  duty: Duty,
  date: string,
  arrival: number,
  excused: number[][],
) =>
  assessPunchDay(
    { employeeId: "test", duty, date, arrival, departure: null, excused },
    0,
  ).late;
import { newDutyOptions } from "../src/duty-options.js";

test("published settings, employee clock, approved leave and payroll use the same versions", async () => {
  process.env.APP_ENV = "test";
  process.env.DEV_API_TOKEN = "attendance-integration-test-token";
  delete process.env.DATABASE_URL;
  delete process.env.PGLITE_DIR;
  const db = await openDatabase(),
    app = buildApp(db);
  const headers = { authorization: "Bearer " + process.env.DEV_API_TOKEN };
  const base = "/api/v1/attendance";
  const date = taipeiDate();
  const starts = "2026-01-01";
  const api = (
    method: "GET" | "POST" | "PUT" | "PATCH",
    url: string,
    payload?: unknown,
  ) =>
    app.inject({
      method,
      url,
      headers,
      payload: payload === undefined ? undefined : JSON.stringify(payload),
      ...(payload === undefined
        ? {}
        : { headers: { ...headers, "content-type": "application/json" } }),
    });
  const ok = async (
    method: "GET" | "POST" | "PUT" | "PATCH",
    url: string,
    payload?: unknown,
  ) => {
    const r = await api(method, url, payload);
    assert.ok(r.statusCode >= 200 && r.statusCode < 300, r.body);
    return r.json();
  };
  try {
    await migrate(db);
    await seedCoreDemo((method, path, body) => ok(method, path, body));
    const employeeId = "DEMO_HR";
    const person = await ok("GET", "/api/v1/employees/" + employeeId);
    const workDate = date < person.hireDate ? person.hireDate : date;
    async function draft(name: string, config: unknown) {
      return ok("POST", base + "/settings", {
        name,
        starts,
        ends: null,
        config,
      });
    }
    async function publish(s: { id: number; revision: number }) {
      return ok("POST", base + "/settings/" + s.id + "/status", {
        status: "published",
        revision: s.revision,
      });
    }
    const point = await publish(
      await draft("測試打卡點", {
        kind: "point",
        methods: ["ip", "wifi"],
        networks: ["127.0.0.0/8"],
        ssids: ["Office"],
        latitude: null,
        longitude: null,
        radius: null,
      }),
    );
    const sick = {
      kind: "leave",
      category: "sick",
      unit: "hour",
      limitDays: 30,
      quotaPeriod: "year",
      bonus: "proportional",
      bonusGraceDays: 0,
      bands: [{ upTo: null, paid: 50 }],
      notice: "",
      proof: "",
    };
    const bad = await draft("錯誤規則", {
      ...sick,
      bands: [{ upTo: null, paid: 0 }],
    });
    assert.equal(
      (
        await api("POST", base + "/settings/" + bad.id + "/status", {
          status: "published",
          revision: 1,
        })
      ).statusCode,
      422,
    );
    const leave = await publish(
      await draft("測試病假", { ...sick, requiresProof: true }),
    );
    async function grouped(name:string, ...definitions:(typeof leave)[]) {
      return publish(await draft(name,{kind:'leaveGroup',members:definitions.map(s=>({
        key:s.code,definitionId:s.id,name:s.name,rule:s.config
      }))}))
    }
    const sickGroup=await grouped('病假制度群組',leave)
    const config: Duty = {
      kind: "duty",
      mode: "fixed",
      start: "09:00",
      end: "18:00",
      breakStart: "12:00",
      breakMinutes: 60,
      week: ["regularOff", "work", "work", "work", "work", "work", "rest"],
      dates: [{ date: workDate, type: "work" }],
      points: [point.id],
      leaves: [leave.id],
    };
    assert.equal(lateMinutes(config, workDate, 9 * 60 + 18, []), 18);
    assert.equal(
      lateMinutes(
        { ...config, options: { ...newDutyOptions(), flexMinutes: 15 } },
        workDate,
        9 * 60 + 18,
        [],
      ),
      3,
    );
    assert.equal(
      lateMinutes(config, workDate, 10 * 60 + 10, [[9 * 60, 10 * 60]]),
      10,
    );
    assert.equal(
      lateMinutes(
        { ...config, start: "23:00", end: "07:00" },
        workDate,
        1440 + 20,
        [],
      ),
      80,
    );
    const work = {
      employeeId,
      date: workDate,
      duty: config,
      arrival: 540,
      departure: 1080,
      excused: [] as number[][],
    };
    assert.deepEqual(assessPunchDay(work, 1200).issues, []);
    assert.deepEqual(
      assessPunchDay({ ...work, departure: 1050 }, 1200).issues,
      ["早退 30 分鐘"],
    );
    assert.deepEqual(
      assessPunchDay({ ...work, departure: null }, 600).issues,
      [],
    );
    assert.deepEqual(
      assessPunchDay({ ...work, arrival: null, departure: null }, 1200).issues,
      ["缺上班卡", "缺下班卡"],
    );
    assert.deepEqual(
      assessPunchDay(
        { ...work, arrival: null, departure: null, excused: [[540, 1080]] },
        1200,
      ).issues,
      [],
    );
    const group = await publish(await draft("測試值班", config));
    async function access(
      id: string,
      date: string,
      points: number[],
      leaves: number[],
      annualId: number | null = null,
    ) {
      const before = await ok(
        "GET",
        base + "/employee-access?employeeId=" + id + "&date=" + date,
      );
      return ok("POST", base + "/employee-access", {
        employeeId: id,
        date,
        points,
        leaves,
        annualId,
        revision: before.revision,
        previousStart: before.starts,
      });
    }
    const raw=await ok('GET',base+'/employee-access?employeeId='+employeeId+'&date='+workDate)
    assert.equal((await api('POST',base+'/employee-access',{employeeId,date:workDate,points:[point.id],leaves:[leave.id],annualId:null,previousStart:raw.starts,revision:raw.revision})).statusCode,422)
    await access(employeeId, workDate, [point.id], [sickGroup.id]);
    const a = { employeeId, dutyId: group.id, starts: workDate, ends: null };
    await ok("POST", base + "/assignments", a);
    assert.equal((await api("POST", base + "/assignments", a)).statusCode, 422);
    assert.equal(
      (
        await ok(
          "GET",
          base + "/policy?employeeId=" + employeeId + "&date=" + workDate,
        )
      ).leaves[0].id,
      sickGroup.id,
    );
    assert.equal(
      (
        await api("POST", base + "/settings/" + point.id + "/status", {
          status: "retired",
          revision: point.revision,
        })
      ).statusCode,
      422,
    );
    const request = {
      employeeId,
      date: workDate,
      leaveId: sickGroup.id, memberKey:leave.code,
      start: "09:00",
      end: "18:00",
      reason: "測試病假",
    };
    assert.equal(
      (await api("POST", base + "/requests", request)).statusCode,
      422,
    );
    const proof = {
      name: "證明.pdf",
      data: Buffer.from("%PDF-1.4\nfixture").toString("base64"),
    };
    assert.equal(
      (
        await api("POST", base + "/requests", {
          ...request,
          proof: { ...proof, data: "YWJj" },
        })
      ).statusCode,
      422,
    );
    const entry = await ok("POST", base + "/requests", { ...request, proof });
    assert.deepEqual(
      await ok("GET", base + "/requests/" + entry.id + "/proof"),
      { ...proof, type: "application/pdf" },
    );

    const newRule = {
      name: "曆年制測試",
      starts: "2026-01-01",
      config: { ...standardAnnual, mode: "calendar" },
    };
    await ok("POST", base + "/annual-policies", newRule);
    assert.equal(
      (await api("POST", base + "/annual-policies", newRule)).statusCode,
      422,
    );
    assert.equal(
      (await ok("GET", base + "/annual-policies")).rules[0].config.mode,
      "calendar",
    );
    const month = workDate.slice(0, 7);
    const list = await ok("GET", base + "/requests?month=" + month);
    assert.ok(
      list.some(
        (r: { id: number; status: string }) =>
          r.id === entry.id && r.status === "pending",
      ),
    );
    assert.deepEqual(await ok("GET", base + "/requests?month=2001-01"), []);
    const roster = await ok("GET", base + "/record-roster?month=" + month);
    assert.equal(
      roster.find((r: { id: string }) => r.id === employeeId)?.annualMinutes,
      0,
    );
    const personalRoster = await ok(
      "GET",
      base + "/record-roster?month=" + month + "&employeeId=" + employeeId,
    );
    assert.deepEqual(
      personalRoster.map((row: { id: string }) => row.id),
      [employeeId],
    );
    assert.deepEqual(
      await ok(
        "GET",
        base + "/requests?month=" + month + "&employeeId=DEMO_MGR",
      ),
      [],
    );
    const duties = await ok("GET", base + "/settings");
    assert.equal(
      duties.find((s: { id: number }) => s.id === group.id).appliedCount,
      workDate === date ? 1 : 0,
    );

    assert.equal(
      (await api("POST", base + "/requests", request)).statusCode,
      422,
    );
    await db.query("UPDATE attendance_settings SET status='draft' WHERE id=$1",[sickGroup.id])
    assert.equal((await api('POST',base+'/requests/'+entry.id+'/review',{status:'approved',reason:'複核'})).statusCode,422)
    await db.query("UPDATE attendance_settings SET status='published' WHERE id=$1",[sickGroup.id])
    await ok("POST", base + "/requests/" + entry.id + "/review", {
      status: "approved",
      reason: "測試核對",
    });
    await ok("PUT", "/api/v1/employees/" + employeeId + "/compensation", {
      regularSalary: 30000,
      probationSalary: 30000,
      attendanceBonus: 3000,
    });
    const preview = await ok(
      "GET",
      base +
        "/payroll-preview?employeeId=" +
        employeeId +
        "&month=" +
        workDate.slice(0, 7),
    );
    assert.equal(preview.deduction, 548);
    assert.equal(preview.issued, 2900);
    if (!preview.issues.length) assert.equal(preview.total, 32352);
    await ok("POST", base + "/requests/" + entry.id + "/review", {
      status: "withdrawn",
      reason: "測試銷假",
    });
    const after = await ok(
      "GET",
      base +
        "/payroll-preview?employeeId=" +
        employeeId +
        "&month=" +
        workDate.slice(0, 7),
    );
    assert.equal(after.deduction, 0);
    if (workDate === date) {
      const punch = {
        employeeId,
        date,
        action: "in",
        pointId: point.id,
        method: "ip",
      };
      const first = await ok("POST", base + "/punches", punch);
      assert.equal((await ok("POST", base + "/punches", punch)).id, first.id);
      const manual = {
        ...punch,
        action: "out",
        at: new Date().toISOString(),
        reason: "補登下班時間",
      };
      const diary = {
        employeeId,
        date,
        completed: "已完成交接",
        issues: "等待回覆",
        nextStep: "追蹤案件",
        attachments: ["https://example.test/file"],
        files: [
          {
            name: "交接記錄.mp4",
            content: Buffer.from("test-video-bytes").toString("base64"),
          },
        ],
        proxyReason: "代填測試",
      };
      const dayUrl =
        base + "/record-day?employeeId=" + employeeId + "&date=" + date;
      assert.equal((await ok("GET", dayUrl)).journal, null);
      assert.equal(
        (await api("POST", base + "/work-logs", diary)).statusCode,
        422,
      );
      await ok("POST", base + "/manual-punches", manual);
      await ok("POST", base + "/work-logs", diary);
      const detail = await ok("GET", dayUrl);
      assert.deepEqual(
        detail.punches.map((p: { action: string }) => p.action),
        ["in", "out"],
      );
      assert.deepEqual(detail.journal.attachments, diary.attachments);
      assert.equal(detail.journal.files[0].name, diary.files[0]!.name);
      const file = await api(
        "GET",
        base + "/work-log-files/" + detail.journal.files[0].id,
      );
      assert.equal(file.statusCode, 200);
      assert.equal(file.rawPayload.toString("base64"), diary.files[0]!.content);
      assert.equal(detail.journal.completed, diary.completed);
      assert.equal(detail.journal.proxyReason, diary.proxyReason);
      assert.equal(
        (await api("POST", base + "/work-logs", diary)).statusCode,
        422,
      );
      const journalList = await ok("GET", base + "/work-logs?month=" + month);
      assert.equal(journalList.length, 1);
      assert.ok(!("completed" in journalList[0]));
      assert.equal(
        (await ok("GET", base + "/record-day?employeeId=DEMO_MGR&date=" + date))
          .journal,
        null,
      );
      assert.equal(
        (await api("POST", base + "/manual-punches", manual)).statusCode,
        422,
      );
      const rows = await ok("GET", base + "/punches?month=" + month);
      assert.ok(
        rows.some(
          (r: { method: string; employeeId: string }) =>
            r.method === "manual" && r.employeeId === employeeId,
        ),
      );
    }
    const personal = {
      ...sick,
      category: "personal",
      limitDays: 14,
      bonus: "protect",
    };
    const assignment = (
      await ok("GET", base + "/assignments?employeeId=" + employeeId)
    )[0];
    await ok("PATCH", base + "/assignments/" + assignment.id, {
      ends: workDate,
    });
    const addDays = (offset: number) =>
      new Date(Date.parse(workDate) + offset * 86400000)
        .toISOString()
        .slice(0, 10);
    const policyUrl = (date: string) =>
      base + "/policy?employeeId=" + employeeId + "&date=" + date;
    const personalDefinition = await publish(await draft("標準事假", personal));
    let otherGroupId = leave.id;
    for (const [index, rate] of [50, 100].entries()) {
      const day = addDays(index + 1);
      const label = index === 0 ? "A" : "B";
      const bundle = await publish(
        await draft("群組" + label, {
          kind: "leaveGroup",
          members: [
            {
              key: personalDefinition.code,
              definitionId: personalDefinition.id,
              name: "事假",
              rule: { ...personal, bands: [{ upTo: null, paid: 0 }] },
            },
            {
              key: leave.code,
              definitionId: leave.id,
              name: "病假",
              rule: {
                ...sick,
                bonus: "protect",
                bands: [{ upTo: null, paid: rate }],
              },
            },
          ],
        }),
      );
      const duplicate = await api("POST", base + "/settings", {
        name: "重複假別",
        starts,
        ends: null,
        config: {
          ...bundle.config,
          members: [bundle.config.members[0], bundle.config.members[0]],
        },
      });
      assert.equal(duplicate.statusCode, 422);
      const duty = await publish(
        await draft("制度" + label, {
          ...config,
          leaves: [bundle.id],
          dates: [{ date: day, type: "work" }],
        }),
      );
      await ok("POST", base + "/assignments", {
        ...a,
        dutyId: duty.id,
        starts: day,
        ends: day,
      });
      await access(employeeId, day, [point.id], [bundle.id]);
      const policy = await ok("GET", policyUrl(day));
      assert.deepEqual(
        policy.leaves.map((m: { name: string }) => m.name),
        ["事假", "病假"],
      );
      const apply = {
        ...request,
        date: day,
        leaveId: bundle.id,
        memberKey: leave.code,
      };
      for (const invalid of [
        { ...apply, memberKey: "unknown" },
        { ...apply, leaveId: otherGroupId },
        { ...apply, memberKey: null },
      ])
        assert.equal(
          (await api("POST", base + "/requests", invalid)).statusCode,
          422,
        );
      const submitted = await ok("POST", base + "/requests", apply);
      await ok("POST", base + "/requests/" + submitted.id + "/review", {
        status: "approved",
        reason: "核對給薪",
      });
      const pay = await ok(
        "GET",
        base +
          "/payroll-preview?employeeId=" +
          employeeId +
          "&month=" +
          day.slice(0, 7),
      );
      const line = pay.rows.find((r: { date: string }) => r.date === day);
      assert.equal(line.name, "病假");
      assert.equal(line.deduction, rate === 50 ? 550 : 0);
      otherGroupId = bundle.id;
    }
    assert.equal(
      (await ok("GET", base + "/assignments?employeeId=another")).length,
      0,
    );
    const options = newDutyOptions();
    options.flexMinutes = 30;
    options.holidayRest = true;
    options.correction.enabled = true;
    options.deductions.late = 2;
    const configured = await draft("工時與考勤", { ...config, options });
    assert.deepEqual(configured.config.options, options);
    const fixed = { ...config, dates: [], options };
    const calendar = await ok("GET", base + "/holidays/2026");
    assert.equal(dayKind(fixed, "2026-12-25", calendar.holidays), "holiday");
    assert.equal(calendar.holidays["2026-10-09"], "補假");
    assert.equal(calendar.holidays["2026-10-17"], undefined);
    const handbook: Duty = {
      ...fixed,
      start: "13:00",
      end: "22:00",
      breakStart: "",
      breakMinutes: 60,
      options: { ...options, flexMinutes: 0 },
      week: ["regularOff", "rest", "work", "work", "work", "work", "work"],
      leaves: [personalDefinition.id, leave.id],
    };
    assert.equal(
      dayKind(
        {
          ...handbook,
          mode: "scheduled",
          dates: [{ date: "2026-12-25", type: "work" }],
        },
        "2026-12-25",
        calendar.holidays,
      ),
      "holiday",
    );
    const marketing = await publish(await draft("守則試填：行銷部", handbook));
    const employee = "DEMO_MGR";
    await ok("POST", base + "/assignments", {
      employeeId: employee,
      dutyId: marketing.id,
      starts: "2026-10-05",
      ends: "2026-10-26",
    });
    const handbookGroup=await grouped("行銷守則群組",personalDefinition,leave)
    await access(
      employee,
      "2026-10-05",
      [point.id],
      [handbookGroup.id],
    );
    const calendarPath =
      base + "/employee-holidays?employeeId=" + employee + "&month=2026-10";
    const dates = await ok("GET", calendarPath);
    assert.deepEqual(
      dates.map((s: { date: string }) => s.date),
      ["2026-10-09", "2026-10-10", "2026-10-25", "2026-10-26"],
    );
    assert.equal(
      dates.find((r: { date: string }) => r.date === "2026-10-25").review,
      true,
    );
    assert.equal(
      dates.find((r: { date: string }) => r.date === "2026-10-10").review,
      false,
    );
    assert.deepEqual(await ok("GET", calendarPath), dates);
    const [monthRecord] = await ok("GET", base + "/record-roster?employeeId=" + employee + "&month=2026-10");
    assert.deepEqual(monthRecord.holidays, Object.fromEntries(dates.map((d: { date: string; name: string }) => [d.date, d.name])));
    assert.equal(monthRecord.punchDays["2026-10-09"], undefined);
    assert.equal(monthRecord.calendarUnavailable, false);
    const policy = await ok(
      "GET",
      base + "/policy?employeeId=" + employee + "&date=2026-10-09",
    );
    assert.equal(policy.day, "holiday");
    assert.equal(policy.holidayName, "補假");
    assert.equal(
      (
        await api("POST", base + "/requests", {
          ...request,
          employeeId: employee,
          date: "2026-10-09",
          start: "13:00",
          end: "22:00",
        })
      ).statusCode,
      422,
    );
    const personalEntry = await ok("POST", base + "/requests", {
      ...request,
      employeeId: employee,
      leaveId: handbookGroup.id, memberKey:personalDefinition.code,
      date: "2026-10-08",
      start: "13:00",
      end: "22:00",
    });
    assert.ok(personalEntry.id);
    const partial = await api("POST", base + "/requests", {
      ...request, leaveId:handbookGroup.id,
      employeeId: employee,
      date: "2026-10-07",
      start: "15:00",
      end: "16:00",
    });
    assert.equal(partial.statusCode, 422);
    assert.match(partial.json().error, /休息時段/);
    assert.equal(
      (await ok("GET", base + "/requests?employeeId=" + employee))[0].minutes,
      480,
    );
    const annual = await publish(
      await draft("部門特休", {
        ...sick,
        category: "annual",
        limitDays: null,
        bonus: "protect",
        bands: [{ upTo: null, paid: 100 }],
      }),
    );
    const annualGroup=await grouped("特休群組",annual)
    const annualDate = "2029-10-02";
    const annualDuty = await publish(
      await draft("驗證部門額度", {
        ...config,
        dates: [{ date: annualDate, type: "work" }],
        leaves: [annual.id],
      }),
    );
    await ok("POST", base + "/assignments", {
      employeeId: employee,
      dutyId: annualDuty.id,
      starts: annualDate,
      ends: annualDate,
    });
    const rule = { ...standardAnnual, days: [4, 8, 12, 18, 20, 21] };
    const assignedRule = await ok("POST", base + "/annual-policies", {
      name: "個人特休",
      starts: "2029-01-01",
      config: rule,
    });
    await access(
      employee,
      annualDate,
      [point.id],
      [annualGroup.id],
      assignedRule.id,
    );
    await db.query(
      "INSERT INTO employee_attendance_access(employee_id,starts,points,leaves,inherited) VALUES($1,'2030-01-01','{}','{}',true)",
      [employee],
    );
    await db.query(
      "INSERT INTO employee_annual_rules(employee_id,starts,rule_id,inherited) VALUES($1,'2030-01-01',NULL,true)",
      [employee],
    );
    const laterAccess = await ok(
      "GET",
      base + "/employee-access?employeeId=" + employee + "&date=2030-01-02",
    );
    assert.deepEqual(laterAccess.points, [point.id]);
    assert.equal(laterAccess.annualId, assignedRule.id);
    const annualPolicy = () =>
      ok(
        "GET",
        base + "/policy?employeeId=" + employee + "&date=" + annualDate,
      );
    assert.equal((await annualPolicy()).leaves[0].remaining, 18);
    await ok("POST", base + "/requests", {
      ...request,
      employeeId: employee,
      date: annualDate,
      leaveId: annualGroup.id, memberKey:annual.code,
    });
    assert.equal((await annualPolicy()).leaves[0].remaining, 17);
    const handbookSick = await draft("守則病假原文", {
      ...sick,
      bands: [
        { upTo: 1, paid: 50 },
        { upTo: null, paid: 0 },
      ],
      proof: "連續達一日須附醫療證明，返工後下一工作日補件",
    });
    assert.equal(
      (
        await api("POST", base + "/settings/" + handbookSick.id + "/status", {
          status: "published",
          revision: handbookSick.revision,
        })
      ).statusCode,
      422,
    );
    assert.equal((await api("GET", base + "/holidays/2099")).statusCode, 422);
    assert.equal(
      dayKind(
        {
          ...fixed,
          dates: [{ date: "2026-12-25", type: "work", overrideHoliday: true }],
        },
        "2026-12-25",
        calendar.holidays,
      ),
      "work",
    );
    assert.equal(
      dayKind(
        { ...fixed, options: { ...options, holidayRest: false } },
        "2026-12-25",
      ),
      "work",
    );
    assert.equal(flexDuty(fixed, "09:15").end, "18:15");
    assert.equal(flexDuty(fixed, "09:45").end, "18:30");
    assert.equal(flexDuty(fixed, "08:00").breakStart, "11:30");
    assert.throws(() =>
      validateSetting(
        {
          name: "補卡",
          starts,
          ends: null,
          config: {
            ...fixed,
            options: {
              ...options,
              correction: { ...options.correction, types: [] },
            },
          },
        },
        true,
      ),
    );
    const overnight = {
      ...config,
      start: "22:00",
      end: "06:00",
      breakStart: "02:00",
      breakMinutes: 30,
    };
    assert.equal(shiftBounds(overnight).net, 450);
    assert.equal(leaveInterval(overnight, "01:30", "03:00").minutes, 60);
    const pastDate='2020-01-07'
    const oldEmployee=await ok('POST','/api/v1/employees',{id:'PAST',name:'歷史缺卡',
      hireDate:'2019-01-01',companyId:person.companyId,departmentId:person.departmentId,employmentStage:'regular'})
    const pastShift=await publish(await ok('POST',base+'/settings',{name:'歷史班表',starts:pastDate,ends:null,config:{...config,dates:[]}}))
    await ok('POST',base+'/assignments',{employeeId:oldEmployee.id,dutyId:pastShift.id,starts:pastDate,ends:'2020-01-09'})
    const pastRoster=()=>ok('GET',base+'/record-roster?employeeId=PAST&month=2020-01')
    await ok('PUT','/api/v1/employees/PAST/compensation',{regularSalary:30000})
    const oldPoint=await publish(await ok('POST',base+'/settings',{name:'歷史打卡點',starts:pastDate,ends:null,config:point.config}))
    await access('PAST',pastDate,[oldPoint.id],[])
    for(const [action,clock] of [['in','09:20'],['out','18:00']]) {
      await ok('POST',base+'/manual-punches',{employeeId:'PAST',date:'2020-01-08',action,pointId:oldPoint.id,at:'2020-01-08T'+clock+':00+08:00',reason:'測試'})
    }
    const payroll=await ok('GET',base+'/payroll-preview?employeeId=PAST&month=2020-01')
    assert.ok(payroll.issues.some((issue:string)=>issue.includes('遲到 20 分鐘')))
    assert.equal(payroll.total,null)
    assert.ok(payroll.issues.some((issue:string)=>issue.includes(pastDate)&&issue.includes('缺上班卡')))
    const original=(await pastRoster())[0].punchDays
    assert.deepEqual(original[pastDate],['缺上班卡','缺下班卡'])
    await ok('PATCH','/api/v1/employees/PAST',{status:'departed',reason:'離職'})
    await ok('POST',base+'/settings/'+pastShift.id+'/status',{status:'retired',revision:pastShift.revision})
    assert.deepEqual((await pastRoster())[0].punchDays,original)
    // A future combined assignment must not change the work date or erase a later reservation.
    const eid='DEMO_SERVICE'
    const accessOn=(day:string)=>ok('GET',base+'/employee-access?employeeId='+eid+'&date='+day)
    const writeOn=async(day:string,dutyId:number|null, pointIds:number[],annualId:number|null=null)=>{
      const state=await accessOn(day)
      return {employeeId:eid,date:day,points:pointIds,leaves:[sickGroup.id],annualId,
        revision:state.revision,previousStart:state.starts,previousDuty:state.duty,dutyId,dutyEnds:null}
    }
    const firstPlan=await writeOn('2031-01-01',group.id,[point.id],assignedRule.id)
    await ok('POST',base+'/employee-access',firstPlan)
    assert.equal((await api('POST',base+'/employee-access',firstPlan)).statusCode,422)
    const futureShift=await publish(await draft('後續指派',config))
    await ok('POST',base+'/employee-access',await writeOn('2031-02-01',futureShift.id,[]))
    await ok('POST',base+'/employee-access',await writeOn('2031-01-15',null,[]))
    assert.equal((await accessOn('2031-01-14')).duty.dutyId,group.id)
    assert.deepEqual((await accessOn('2031-01-14')).points,[point.id])
    assert.equal((await accessOn('2031-01-14')).annualId,assignedRule.id)
    assert.equal((await accessOn('2031-01-15')).duty,null)
    assert.equal((await accessOn('2031-02-01')).duty.dutyId,futureShift.id)
    const invalidDuty=await writeOn('2031-02-02',point.id,[point.id])
    assert.equal((await api('POST',base+'/employee-access',invalidDuty)).statusCode,422)
    assert.deepEqual((await accessOn('2031-02-02')).points,[])
    const history=await ok('GET',base+'/employee-access/history?employeeId='+eid)
    const change=history.find((r:{date:string})=>r.date==='2031-01-15')
    assert.equal(change.before.dutyId,group.id)
    assert.equal(change.after.dutyId,null)
    assert.ok(change.at && change.actor)
    // A real assignment drives both the schedule queue and the employee's daily policy.
    const next = new Date(taipeiDate().slice(0,7)+'-01T00:00:00Z')
    next.setUTCMonth(next.getUTCMonth()+1)
    const nextMonth = next.toISOString().slice(0,7), firstDay=nextMonth+'-01', secondDay=nextMonth+'-02'
    const rosterEmployee='DEMO_SCHED'
    const shift=await publish(await draft('逐日班表',{...config,mode:'scheduled',dates:[{date:firstDay,type:'work'}]}))
    await ok('POST',base+'/assignments',{employeeId:rosterEmployee,dutyId:shift.id,starts:firstDay,ends:null})
    for(const [kind,day] of [['work',firstDay],['rest',secondDay]] as const){
      const body={employeeId:rosterEmployee,dates:[day],kind,reason:'月排班測試'}
      if(kind==='rest'){
        await ok('POST',base+'/schedule-days',{...body,kind:'work'})
        const records=await ok('GET',base+'/schedule-days?month='+nextMonth+'&kind=work')
        const previous=records.find((r:{date:string})=>r.date===day)
        await ok('POST',base+'/schedule-days/decision',{ids:[previous.id],action:'publish'})
      }
      await ok('POST',base+'/schedule-days',body)
      assert.equal((await api('POST',base+'/schedule-days',body)).statusCode,422)
      const [row]=await ok('GET',base+'/schedule-days?month='+nextMonth+'&kind='+kind)
      assert.equal(row.employeeId,rosterEmployee)
      if(kind==='rest') {
        const policyPath=base+'/policy?employeeId='+rosterEmployee+'&date='+day
        const previous=(await ok('GET',policyPath)).day
        assert.equal(previous,'work')
        assert.equal((await api('POST',base+'/schedule-days/decision',{ids:[row.id],action:'publish'})).statusCode,422)
        await ok('POST',base+'/schedule-days/decision',{ids:[row.id],action:'approve',opinion:'同意排休'})
        assert.equal((await ok('GET',policyPath)).day,previous)
        assert.equal((await ok('GET',base+'/schedule-days?month='+nextMonth+'&kind=rest'))[0].status,'approved')
      }
      await ok('POST',base+'/schedule-days/decision',{ids:[row.id],action:'publish'})
      assert.equal((await ok('GET',base+'/policy?employeeId='+rosterEmployee+'&date='+day)).day,kind)
    }
  } finally {
    await app.close();
  }
});

test("department entitlement respects anniversaries, calendar splits and enhanced tiers", () => {
  const hire = "2025-07-01";
  assert.equal(annualPeriod(hire, "2025-12-31", standardAnnual).days, 0);
  assert.equal(annualPeriod(hire, "2026-01-01", standardAnnual).days, 3);
  assert.equal(annualPeriod(hire, "2026-07-01", standardAnnual).days, 7);
  assert.equal(annualPeriod(hire, "2035-07-01", standardAnnual).days, 16);
  assert.equal(annualPeriod(hire, "2050-07-01", standardAnnual).days, 30);
  const calendar = { ...standardAnnual, mode: "calendar" as const };
  assert.equal(annualPeriod(hire, "2026-01-01", calendar).days, 3);
  assert.equal(annualPeriod(hire, "2026-07-01", calendar).days, 6.5);
  assert.equal(
    annualPeriod(hire, "2026-07-01", {
      ...calendar,
      days: [4, 8, 10, 14, 15, 16],
    }).days,
    8,
  );
  assert.equal(
    annualPeriod("2024-02-29", "2025-02-28", standardAnnual).days,
    7,
  );
});
