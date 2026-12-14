import { newDutyOptions } from '../../../../backend/src/duty-options'
export { newDutyOptions }
import { z } from 'zod'
import { annualConfig, type AnnualConfig } from '../../../../backend/src/annual-entitlement'
import { apiBase, request } from './backend-core'
import type {
  Config,
  Setting as BaseSetting,
  Duty,
  Leave,
  LeaveGroup,
  Point,
} from '../../../../backend/src/attendance-rules'
export type Setting = BaseSetting & { companyId?: number | null; departmentId?: number | null }
export type { Config, Duty, Leave, LeaveGroup, Point }
export const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' })
export const methodNames = { gps: 'GPS 定位', ip: 'IP', wifi: 'Wi-Fi 名稱' }
export const dayNames = {
  work: '工作日',
  rest: '休息日',
  regularOff: '例假',
  holiday: '國定假日',
  unplanned: '待排班',
}
export const categories: Record<Leave['category'], string> = {
  personal: '普通事假',
  sick: '普通病假',
  family: '家庭照顧假',
  care: '照顧家人事假',
  menstrual: '生理假',
  annual: '特休',
  marriage: '婚假',
  bereavement: '喪假',
  maternity: '產假',
  prenatal: '產檢假',
  partner: '陪產檢及陪產假',
  official: '公假',
  occupational: '公傷病假',
  custom: '公司自訂假',
}
export const bonusNames = {
  protect: '保留全勤',
  proportional: '按普通病假時數比例',
  manual: '個案核定',
}
export function newLeave(category: Leave['category'] = 'personal'): Leave {
  const half = category === 'sick' || category === 'menstrual'
  const unpaid = ['personal', 'care', 'family'].includes(category)
  const caps: Partial<Record<Leave['category'], number>> = {
    personal: 14,
    care: 14,
    family: 7,
    sick: 30,
    marriage: 8,
    menstrual: 1,
    partner: 7,
    prenatal: 7,
  }
  return {
    kind: 'leave',
    category,
    limitDays: caps[category] ?? null,
    unit: 'hour',
    quotaPeriod:
      category === 'menstrual'
        ? 'month'
        : ['marriage', 'maternity', 'bereavement', 'partner', 'prenatal', 'occupational'].includes(
              category
            )
          ? 'event'
          : 'year',
    bonus: 'protect',
    bonusGraceDays: 0,
    bands: [{ upTo: null, paid: half ? 50 : unpaid ? 0 : 100 }],
    proof: '',
    notice: '',
  }
}
export function newConfig(kind: Config['kind']): Config {
  if (kind === 'point')
    return {
      kind,
      methods: ['gps'],
      latitude: null,
      longitude: null,
      radius: 100,
      networks: [],
      ssids: [],
    }
  if (kind === 'leave') return newLeave()
  if (kind === 'leaveGroup') return { kind, members: [] }
  return {
    kind,
    options: newDutyOptions(),
    mode: 'fixed',
    start: '09:00',
    end: '18:00',
    breakStart: '12:00',
    breakMinutes: 60,
    week: ['regularOff', 'work', 'work', 'work', 'work', 'work', 'rest'],
    points: [],
    leaves: [],
    dates: [],
  }
}
const endpoint = '/api/v1/attendance/'
const id = z.object({ id: z.number() })
const setting = z.object({
  companyId: z.number().nullable().optional(),
  departmentId: z.number().nullable().optional(),
  appliedCount: z.number().int().nonnegative().optional(),
  id: z.number(),
  code: z.string(),
  name: z.string(),
  starts: z.iso.date(),
  ends: z.iso.date().nullable(),
  version: z.number(),
  revision: z.number(),
  status: z.enum(['draft', 'published', 'retired']),
  config: z.custom<Config>(
    (v) =>
      !!v &&
      typeof v === 'object' &&
      'kind' in v &&
      ['point', 'leave', 'leaveGroup', 'duty'].includes(String(v.kind))
  ),
})
const assignment = z.object({
  id: z.number(),
  employeeId: z.string(),
  employeeName: z.string(),
  dutyId: z.number(),
  starts: z.string(),
  ends: z.string().nullable(),
})
const option = id.extend({ name: z.string() })
const employeeHoliday = z.object({
  date: z.iso.date(),
  name: z.string(),
  duty: z.string(),
  review: z.boolean(),
})
export type EmployeeHoliday = z.infer<typeof employeeHoliday>
const policy = z.object({
  holidayName: z.string().nullable().optional(),
  duty: z.string(),
  start: z.string(),
  end: z.string(),
  day: z.enum(['work', 'rest', 'regularOff', 'holiday', 'unplanned']),
  points: option.extend({ methods: z.array(z.enum(['gps', 'ip', 'wifi'])) }).array(),
  leaves: option
    .extend({
      key: z.string().nullable(),
      groupName: z.string(),
      remaining: z.number().nullable(),
      requiresProof: z.boolean(),
      notice: z.string(),
      proof: z.string(),
    })
    .array(),
  punches: z.object({ action: z.string(), method: z.string(), at: z.string() }).array(),
})
const rosterPerson = z.object({
  id: z.string(),
  name: z.string(),
  nickname: z.string(),
  department: z.string(),
  title: z.string(),
  lateMinutes: z.number(),
  holidays: z.record(z.string(), z.string()),
  calendarUnavailable: z.boolean(),
  punchDays: z.record(z.string(), z.array(z.string())),
  annualMinutes: z.number(),
})
export type RosterPerson = z.infer<typeof rosterPerson>
const punchRow = id.extend({
  employeeName: z.string(),
  employeeId: z.string(),
  date: z.string(),
  action: z.enum(['in', 'out']),
  at: z.string(),
  method: z.enum(['ip', 'gps', 'wifi', 'manual', 'correction']),
  point: z.string(),
  duty: z.string(),
})
export type PunchRow = z.infer<typeof punchRow>
const entry = id.extend({
  hasProof: z.boolean(),
  leaveCategory: z.string(),
  employeeId: z.string(),
  employeeName: z.string(),
  date: z.string(),
  minutes: z.number(),
  startMin: z.number(),
  endMin: z.number(),
  status: z.enum(['approved', 'rejected', 'pending', 'withdrawn']),
  reason: z.string(),
  leaveName: z.string(),
})
const logHeader = z.object({
  employeeId: z.string(),
  employeeName: z.string(),
  date: z.string(),
  actor: z.string(),
  status: z.enum(['submitted', 'returned']).default('submitted'),
  reviewReason: z.string().default(''),
  proxyReason: z.string(),
  submittedAt: z.string(),
  supervisor: z.string(),
})
const journal = logHeader.extend({
  completed: z.string(),
  issues: z.string(),
  nextStep: z.string(),
  files: z.array(z.object({ id: z.number(), name: z.string(), size: z.number() })).optional(),
  attachments: z.array(z.string()),
})
const recordDay = z.object({
  punches: z.array(
    z.object({
      action: z.enum(['in', 'out']),
      at: z.string(),
      point: z.string(),
      method: z.string(),
      note: z.string().nullable(),
    })
  ),
  journal: journal.nullable(),
})
export type DayRecord = z.infer<typeof recordDay>
export type LogHeader = z.infer<typeof logHeader>
const payroll = z.object({
  base: z.number(),
  bonus: z.number(),
  bonusLoss: z.number(),
  issued: z.number(),
  deduction: z.number(),
  total: z.number().nullable(),
  issues: z.array(z.string()),
  rows: z.array(
    z.object({ date: z.string(), name: z.string(), minutes: z.number(), deduction: z.number() })
  ),
})
export type Policy = z.infer<typeof policy>
export type Assignment = z.infer<typeof assignment>
export type Entry = z.infer<typeof entry>
export type Preview = z.infer<typeof payroll>
const send = (body: unknown, method = 'POST') => ({ method, body: JSON.stringify(body) })
const query = (data: Record<string, string>) => new URLSearchParams(data).toString()
const scheduleDay = z.object({
  id: z.number(),
  employeeId: z.string(),
  employeeName: z.string(),
  dutyName: z.string(),
  companyId: z.number().optional(),
  departmentId: z.number().optional(),
  date: z.string(),
  kind: z.enum(['work', 'rest']),
  status: z.enum(['draft', 'pending', 'approved', 'published', 'rejected', 'superseded']),
  reason: z.string(),
  opinion: z.string(),
})
export function createAttendanceApi(transport: typeof request, prefix: string) {
  const request = transport,
    endpoint = prefix
  return {
    scheduleDays: (month: string, kind?: string) =>
      request(
        scheduleDay.array(),
        endpoint + 'schedule-days?' + query(kind ? { month, kind } : { month })
      ),
    scheduleCreate: (body: {
      employeeId: string
      dates: string[]
      kind: 'work' | 'rest'
      reason: string
    }) => request(z.object({ ok: z.boolean() }), endpoint + 'schedule-days', send(body)),
    scheduleDecide: (
      ids: number[],
      action: 'publish' | 'approve' | 'reject' | 'remove',
      opinion = ''
    ) =>
      request(
        z.object({ ok: z.boolean() }),
        endpoint + 'schedule-days/decision',
        send({ ids, action, opinion })
      ),
    proof: (id: number) =>
      request(
        z.object({ name: z.string(), type: z.string(), data: z.string() }),
        endpoint + 'requests/' + id + '/proof'
      ),
    employeeAccess: (employeeId: string, date: string) =>
      request(
        z.object({
          legacyLabels: z.array(z.object({
            id: z.number(),
            name: z.string(),
            version: z.number(),
            kind: z.string()
          })).default([]),
          remote: z.boolean().default(false),
          remoteUntil: z.string().nullish(),
          points: z.number().array(),
          leaves: z.number().array(),
          annualId: z.number().nullable(),
          duty: z
            .object({
              id: z.number(),
              dutyId: z.number(),
              starts: z.string(),
              ends: z.string().nullable(),
            })
            .nullable(),
          starts: z.string().nullable(),
          revision: z.number(),
        }),
        endpoint + 'employee-access?' + query({ employeeId, date })
      ),
    accessHistory: (employeeId: string) =>
      request(
        z
          .object({
            id: z.number(),
            at: z.string().nullable(),
            actor: z.string(),
            date: z.string().nullable(),
            action: z.string(),
            type: z.string(),
            reason: z.string().optional(),
            before: z.record(z.string(), z.unknown()),
            after: z.record(z.string(), z.unknown()),
          })
          .array(),
        endpoint + 'employee-access/history?' + query({ employeeId })
      ),
    saveAccess: (body: unknown) =>
      request(z.object({ ok: z.boolean() }), endpoint + 'employee-access', send(body)),
    employmentHistory: (employeeId?: string) =>
      request(
        z
          .object({
            id: z.number(),
            date: z.string(),
            employeeName: z.string(),
            employeeId: z.string(),
            effectiveDate: z.string(),
            action: z.string(),
            actor: z.string(),
            reason: z.string(),
            before: z.record(z.string(), z.unknown()),
            after: z.record(z.string(), z.unknown()),
          })
          .array(),
        endpoint + 'employment-history' + (employeeId ? '?' + query({ employeeId }) : '')
      ),
    annualPolicies: () =>
      request(
        z.object({
          rules: z.array(
            z.object({
              id: z.number(),
              companyId: z.number().nullable().optional(),
              departmentId: z.number().nullable().optional(),
              name: z.string(),
              starts: z.iso.date(),
              config: annualConfig,
              revision: z.number(),
            })
          ),
        }),
        endpoint + 'annual-policies'
      ),
    saveAnnual: (body: {
      id?: number
      name: string
      starts: string
      config: AnnualConfig
      revision?: number
    }) => request(id, endpoint + 'annual-policies', send(body)),
    logs: (month: string, employeeId?: string) =>
      request(
        logHeader.array(),
        endpoint + 'work-logs?' + query(employeeId ? { month, employeeId } : { month })
      ),
    day: (employeeId: string, date: string) =>
      request(recordDay, endpoint + 'record-day?' + query({ employeeId, date })),
    logFileUrl: (id: number) => apiBase() + endpoint + 'work-log-files/' + id,
    submitLog: (input: unknown) =>
      request(z.object({ ok: z.boolean() }), endpoint + 'work-logs', send(input)),
    testPoint: (input: unknown) =>
      request(z.object({ passed: z.boolean() }), endpoint + 'test-point', send(input)),
    self: () => request(z.object({ id: z.string(), name: z.string() }), endpoint + 'self'),
    holidays: (year: number) =>
      request(
        z.object({ year: z.number(), holidays: z.record(z.string(), z.string()) }),
        endpoint + 'holidays/' + year
      ),
    employeeHolidays: (employeeId: string, month: string) =>
      request(
        employeeHoliday.array(),
        endpoint + 'employee-holidays?' + query({ employeeId, month })
      ),
    settings: () => request(setting.array(), endpoint + 'settings'),
    save: (
      input: Pick<Setting, 'name' | 'starts' | 'ends' | 'config'> & {
        revision?: number
        sourceId?: number
      },
      editId?: number
    ) =>
      request(
        setting,
        endpoint + 'settings' + (editId ? '/' + editId : ''),
        send(input, editId ? 'PUT' : 'POST')
      ),
    status: (s: Setting, status: 'published' | 'retired') =>
      request(
        setting,
        endpoint + 'settings/' + s.id + '/status',
        send({ status, revision: s.revision })
      ),
    assignments: (employeeId?: string) =>
      request(
        assignment.array(),
        endpoint + 'assignments' + (employeeId ? '?' + query({ employeeId }) : '')
      ),
    endAssignment: (assignmentId: number, ends: string) =>
      request(id, endpoint + 'assignments/' + assignmentId, send({ ends }, 'PATCH')),
    assign: (body: unknown) => request(id, endpoint + 'assignments', send(body)),
    policy: (employeeId: string, date: string) =>
      request(policy, endpoint + 'policy?' + query({ employeeId, date })),
    roster: (month: string, employeeId?: string) =>
      request(
        rosterPerson.array(),
        endpoint + 'record-roster?' + query(employeeId ? { month, employeeId } : { month })
      ),
    monthlyEntries: (month: string, employeeId?: string) =>
      request(
        entry.array(),
        endpoint + 'requests?' + query(employeeId ? { month, employeeId } : { month })
      ),
    manualPunch: (body: unknown) => request(id, endpoint + 'manual-punches', send(body)),
    punches: (month: string, employeeId?: string) =>
      request(
        punchRow.array(),
        endpoint + 'punches?' + query(employeeId ? { month, employeeId } : { month })
      ),
    punch: (body: unknown) => request(id, endpoint + 'punches', send(body)),
    apply: (body: unknown) => request(id, endpoint + 'requests', send(body)),
    entries: (employeeId?: string) =>
      request(
        entry.array(),
        endpoint + 'requests' + (employeeId ? '?' + query({ employeeId }) : '')
      ),
    review: (entryId: number, status: 'approved' | 'rejected' | 'withdrawn', reason: string) =>
      request(id, endpoint + 'requests/' + entryId + '/review', send({ status, reason })),
    payroll: (employeeId: string, month: string) =>
      request(payroll, endpoint + 'payroll-preview?' + query({ employeeId, month })),
  }
}
export const attendanceApi = createAttendanceApi(request, endpoint)
