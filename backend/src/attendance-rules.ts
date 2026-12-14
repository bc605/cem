import { z } from "zod";
import { ApiError } from "./errors.js";

export function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new ApiError(422, message);
}
const text = z.string().trim().min(1).max(120);
const ids = z.array(z.number().int().positive()).max(200);
const list = z.array(text).max(100);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const kind = z.enum(["gps", "ip", "wifi"]);
const point = z.object({
  kind: z.literal("point"),
  methods: z.array(kind).min(1).max(3),
  latitude: z.number().min(-90).max(90).nullable(),
  longitude: z.number().min(-180).max(180).nullable(),
  radius: z.number().positive().max(100000).nullable(),
  networks: list,
  ssids: list,
});
const band = z.object({
  upTo: z.number().positive().max(100000).nullable(),
  paid: z.number().min(0).max(100),
});
export const leaveCategories = [
  "personal",
  "sick",
  "family",
  "care",
  "menstrual",
  "annual",
  "marriage",
  "bereavement",
  "maternity",
  "prenatal",
  "partner",
  "official",
  "occupational",
  "custom",
] as const;
const leave = z.object({
  kind: z.literal("leave"),
  category: z.enum(leaveCategories),
  unit: z.enum(["hour", "day"]),
  limitDays: z.number().positive().max(1000).nullable(),
  bonus: z.enum(["protect", "proportional", "manual"]),
  bonusGraceDays: z.number().nonnegative().max(31).default(0),
  bands: z.array(band).min(1).max(30),
  quotaPeriod: z.enum(["year", "month", "event"]),
  notice: z.string().trim().max(500),
  proof: z.string().trim().max(500),
  requiresProof: z.boolean().optional(),
});
const leaveGroup = z.object({
  kind: z.literal("leaveGroup"),
  members: z
    .array(
      z.object({
        definitionId: z.number().int().positive().optional(),
        key: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
        name: text,
        rule: leave,
      }),
    )
    .min(1)
    .max(100),
});
export type LeaveGroup = z.infer<typeof leaveGroup>;
const day = z.enum(["work", "rest", "regularOff", "holiday"]);
const amount = z.number().min(0).max(1000000).nullable();
const dutyOptions = z.object({
  holidayRest: z.boolean(),
  calendarSource: z.literal("TW").optional(),
  holidays: z.array(z.iso.date()).max(1200),
  flexMinutes: z.number().int().min(0).max(240),
  deductions: z.object({
    late: amount,
    early: amount,
    absent: amount,
    missed: amount,
  }),
  correction: z.object({
    enabled: z.boolean(),
    types: z.array(z.enum(["in", "out"])).max(2),
    withinDays: z.number().int().min(0).max(366),
    monthlyLimit: z.number().int().min(1).max(100),
    cutoffDay: z.number().int().min(1).max(31),
  }),
});
const duty = z.object({
  options: dutyOptions.optional(),
  kind: z.literal("duty"),
  mode: z.enum(["fixed", "scheduled"]),
  start: time,
  end: time,
  breakStart: z.union([time, z.literal("")]),
  breakMinutes: z.number().int().min(0).max(720),
  week: z.array(day).length(7),
  dates: z
    .array(
      z.object({
        date: z.iso.date(),
        type: day,
        overrideHoliday: z.boolean().optional(),
        start: time.optional(),
        end: time.optional(),
        breakStart: z.union([time, z.literal("")]).optional(),
        breakMinutes: z.number().int().min(0).max(720).optional(),
      }),
    )
    .max(730),
  points: ids.default([]),
  leaves: ids.default([]),
});
export const configSchema = z.discriminatedUnion("kind", [
  point,
  leave,
  leaveGroup,
  duty,
]);
export const settingSchema = z.object({
  name: text,
  starts: z.iso.date(),
  ends: z.iso.date().nullable(),
  config: configSchema,
});
export type Config = z.infer<typeof configSchema>;
export type Duty = z.infer<typeof duty>;
export type Leave = z.infer<typeof leave>;
export type Setting = z.infer<typeof settingSchema> & {
  id: number;
  retiredOn?: string | null;
  code: string;
  version: number;
  revision: number;
  status: "draft" | "published" | "retired";
};
export const storageKind = (config: Config) =>
  config.kind === "leaveGroup" ? "leave" : config.kind;
export function leaveMembers(
  s: Setting,
): { key: string | null; name: string; code: string; rule: Leave }[] {
  if (s.config.kind === "leave")
    return [{ key: null, name: s.name, code: s.code, rule: s.config }];
  if (s.config.kind !== "leaveGroup") return [];
  return s.config.members.map((m) => ({
    ...m,
    code: m.key === "legacy" ? s.code : s.code + "/" + m.key,
  }));
}
export const columns =
  `id,code,version,revision,name,starts::text,ends::text,status,config,retired_on::text AS "retiredOn"`;
export const effective = (s: Setting, date: string) =>
  (s.status === "published" || (s.status==="retired" && !!s.retiredOn && date<s.retiredOn)) && s.starts <= date && (!s.ends || s.ends >= date);
export type Point = z.infer<typeof point>;
export type DayKind = z.infer<typeof day>;
export const minute = (value: string) =>
  Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
export function shiftBounds(d: Duty) {
  const start = minute(d.start);
  let end = minute(d.end);
  if (end < start) end += 1440;
  let pause = d.breakStart ? minute(d.breakStart) : start;
  if (pause < start) pause += 1440;
  return { start, end, pause, net: end - start - d.breakMinutes };
}
export function dutyForDate(duty: Duty, date: string): Duty {
  const override = duty.dates.find((row) => row.date === date);
  return override?.start && override.end
    ? {
        ...duty,
        start: override.start,
        end: override.end,
        breakStart: override.breakStart ?? duty.breakStart,
        breakMinutes: override.breakMinutes ?? duty.breakMinutes,
      }
    : duty;
}
export function flexDuty(duty: Duty, clockIn: string): Duty {
  const limit = duty.options?.flexMinutes ?? 0;
  if (!limit) return duty;
  const delta = ((minute(clockIn) - minute(duty.start) + 2160) % 1440) - 720;
  const offset = Math.min(limit, Math.max(-limit, delta));
  const shift = (value: string) => {
    const minutes = (minute(value) + offset + 1440) % 1440;
    return (
      String(Math.floor(minutes / 60)).padStart(2, "0") +
      ":" +
      String(minutes % 60).padStart(2, "0")
    );
  };
  return {
    ...duty,
    start: shift(duty.start),
    end: shift(duty.end),
    breakStart: duty.breakStart ? shift(duty.breakStart) : "",
  };
}
export function dayKind(
  duty: Duty,
  date: string,
  official?: Record<string, string>,
) {
  const exception = duty.dates.find((row) => row.date === date);

  const options = duty.options;
  if (options?.holidayRest && options.calendarSource === "TW") {
    check(official, "當年度國定假日尚未取得");
    if (official[date] && !exception?.overrideHoliday) return "holiday";
  }
  if (exception) return exception.type;
  return (
    (options?.holidayRest &&
    (options.calendarSource === "TW"
      ? official?.[date]
      : options.holidays.includes(date))
      ? "holiday"
      : undefined) ??
    (duty.mode === "scheduled"
      ? "unplanned"
      : duty.week[new Date(date + "T00:00:00Z").getUTCDay()])
  );
}
export function validateSetting(
  input: z.infer<typeof settingSchema>,
  publishing: boolean,
) {
  check(!input.ends || input.ends >= input.starts, "失效日不可早於生效日");
  const c = input.config;
  if (c.kind === "point") {
    check(new Set(c.methods).size === c.methods.length, "打卡方式不可重複");
    if (c.methods.includes("gps"))
      check(
        c.latitude !== null && c.longitude !== null && c.radius !== null,
        "請填寫座標與打卡半徑",
      );
    if (c.methods.includes("ip"))
      check(
        c.networks.length &&
          c.networks.every(
            (n) =>
              z.union([z.ipv4(), z.ipv6(), z.cidrv4(), z.cidrv6()]).safeParse(n)
                .success,
          ),
        "請輸入有效 IP 或 CIDR 網段",
      );
    if (c.methods.includes("wifi")) check(c.ssids.length, "請填寫 Wi-Fi 名稱");
    check(
      new Set(c.ssids).size === c.ssids.length &&
        new Set(c.networks).size === c.networks.length,
      "允許清單有重複項目",
    );
  }
  if (c.kind === "leaveGroup") {
    const members = c.members;
    check(
      new Set(members.map((m) => m.key)).size === members.length,
      "群組內的假別識別碼重複",
    );
    check(
      new Set(members.map((m) => m.name)).size === members.length,
      "群組內的假別名稱不可重複",
    );
    const types = members
      .map((m) => m.rule.category)
      .filter((c) => c !== "custom");
    check(
      new Set(types).size === types.length,
      "群組內同一法定假別只能設定一次",
    );
    for (const member of members) {
      try {
        validateSetting({ ...input, config: member.rule }, publishing);
      } catch (error) {
        if (error instanceof ApiError)
          throw new ApiError(422, member.name + "：" + error.message);
        throw error;
      }
    }
  }
  if (c.kind === "leave") {
    let last = 0;
    c.bands.forEach((row, i) => {
      check(
        row.upTo === null ? i === c.bands.length - 1 : row.upTo > last,
        "條件上限必須依序遞增，無上限只能放末列",
      );
      const minimum =
        (c.category === "sick" && last < 30) || c.category === "menstrual"
          ? 50
          : [
                "annual",
                "marriage",
                "bereavement",
                "prenatal",
                "partner",
                "official",
              ].includes(c.category)
            ? 100
            : 0;
      if (publishing) check(row.paid >= minimum, "給薪比例低於該假別適用底線");
      last = row.upTo ?? Infinity;
    });
    check(c.bands.at(-1)?.upTo === null, "最後一列需涵蓋剩餘區間");
    if (publishing) {
      if (!["personal", "custom", "sick"].includes(c.category))
        check(c.bonus === "protect", "此假別須保護全勤");
      if (c.category === "sick")
        check(c.bonus !== "manual", "普通病假全勤應保留或按比例計算");
      if (c.bonus === "proportional")
        check(c.category === "sick", "比例減額僅適用普通病假");
      if (["family", "care"].includes(c.category))
        check(c.unit === "hour", "照顧家人須支援小時申請");
      if (c.category === "menstrual")
        check(!c.requiresProof && !c.proof, "生理假免附證明");
      const minima: Partial<Record<Leave["category"], number>> = {
        sick: 30,
        personal: 14,
        family: 7,
        menstrual: 1,
        marriage: 8,
        prenatal: 7,
        partner: 7,
      };
      const min = minima[c.category];
      if (min && c.limitDays !== null)
        check(c.limitDays >= min, "額度低於法定天數");
      if (["sick", "family", "care", "personal"].includes(c.category))
        check(c.quotaPeriod === "year", "此假別應按年度計算");
      if (c.category === "menstrual")
        check(c.quotaPeriod === "month", "生理假應按月計算");
    }
  }
  if (c.kind === "duty") {
    const { net, start, end, pause } = shiftBounds(c);
    if (c.options) {
      const { correction, holidayRest, holidays, flexMinutes } = c.options;
      check(
        !holidayRest || c.options.calendarSource === "TW" || holidays.length,
        "請選擇國定假日日期",
      );
      check(new Set(holidays).size === holidays.length, "國定假日日期重複");
      check(
        !correction.enabled || correction.types.length > 0,
        "請選擇可補卡類型",
      );
      check(
        new Set(correction.types).size === correction.types.length,
        "補卡類型重複",
      );
      check(flexMinutes < net, "彈性分鐘數須短於有效工時");
    }
    check(net > 0 && end - start <= 1440, "上下班或休息時間不正確");
    if (c.breakStart) check(pause + c.breakMinutes <= end, "休息時段超出班次");
    check(
      new Set(c.dates.map((x) => x.date)).size === c.dates.length,
      "同一日期不可重複設定",
    );
    for (const row of c.dates) {
      check(
        Boolean(row.start) === Boolean(row.end),
        "逐日班次須同時設定上下班時間",
      );
      const period = shiftBounds(dutyForDate(c, row.date));
      check(
        period.net > 0 &&
          (!dutyForDate(c, row.date).breakStart ||
            period.pause + dutyForDate(c, row.date).breakMinutes <= period.end),
        "逐日班次與休息時間不符",
      );
    }
    if (publishing) {
      if (c.mode === "fixed")
        check(
          c.week.includes("rest") &&
            c.week.includes("regularOff") &&
            c.week.includes("work"),
          "固定班須分別設定工作日、例假與休息日",
        );
    }
  }
}
export function leaveInterval(duty: Duty, startTime: string, endTime: string) {
  const { start, end, pause, net } = shiftBounds(duty);
  let from = minute(startTime),
    to = minute(endTime);
  if (from < start && end >= 1440) from += 1440;
  if (to <= from && end >= 1440) to += 1440;
  check(from >= start && to <= end && to > from, "請假區間須在當班工作時間內");
  const full = from === start && to === end;
  check(
    full || !duty.breakMinutes || duty.breakStart,
    "彈性休息班須先確認休息時段，才能核算部分工時假",
  );
  const overlap = Math.max(
    0,
    Math.min(to, pause + duty.breakMinutes) - Math.max(from, pause),
  );
  const minutes = full ? net : to - from - overlap;
  check(minutes > 0, "請假區間只有休息時間");
  return { from, to, minutes, days: minutes / net };
}
export function paidDays(rule: Leave, used: number, amount: number) {
  let start = 0,
    paid = 0;
  for (const band of rule.bands) {
    const stop = band.upTo ?? Infinity;
    paid +=
      (Math.max(0, Math.min(stop, used + amount) - Math.max(start, used)) *
        band.paid) /
      100;
    start = stop;
  }
  return paid;
}
