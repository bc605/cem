import { z } from 'zod'

export const monthPerson = z.object({
  employeeId: z.string(),
  employeeNo: z.string(),
  employeeName: z.string(),
  nickname: z.string(),
  department: z.string(),
  calendarUnavailable: z.boolean(),
  lateMinutes: z.number(),
  holidays: z.record(z.string(), z.string()),
  punchDays: z.record(z.string(), z.array(z.string())),
  punches: z.array(
    z.object({
      date: z.string(),
      action: z.string(),
      at: z.string(),
      method: z.string(),
      point: z.string().nullable(),
      note: z.string().nullable(),
    })
  ),
  leaves: z.array(
    z.object({
      date: z.string(),
      name: z.string(),
      status: z.enum(['pending', 'approved', 'rejected', 'withdrawn']),
      category: z.string().nullable(),
      minutes: z.number(),
      startMin: z.number(),
      endMin: z.number(),
    })
  ),
})
export type MonthPerson = z.infer<typeof monthPerson>
