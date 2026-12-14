import { z } from 'zod'
import { adminCall } from './admin'
const unit = z.object({
  version: z.number(),
  directCount: z.number().optional(),
  totalCount: z.number().optional(),
  heads: z.string().optional(),
  id: z.number(),
  name: z.string(),
  code: z.string(),
  status: z.string(),
})
export const orgSchema = z.object({
  companies: z.array(unit),
  departments: z.array(unit.extend({ companyId: z.number(), parentId: z.number().nullable() })),
  teams: z.array(
    unit.extend({
      departmentId: z.number(),
      memberCount: z.number(),
      leaders: z.string().nullable(),
    })
  ),
  canEditPositions: z.boolean(),
  positions: z.array(unit.extend({ employeeCount: z.number() })),
  initialGroups: z.array(z.object({ id: z.number(), name: z.string(), companyId: z.number() })),
})
export const getOrg = (purpose: 'people' | 'organization') =>
  adminCall(orgSchema, 'hr/organization?purpose=' + purpose)
export const employeeSchema = z.object({
  id: z.string(),
  employeeNo: z.string(),
  version: z.number(),
  supervisor: z.string().nullable(),
  supervisorId: z.string().nullable(),
  remote: z.boolean(),
  phone: z.string(),
  messenger: z.string(),
  employmentStage: z.string(),
  probationEndDate: z.string().nullable(),
  birthday: z.string().nullable(),
  nationalId: z.string().nullish(),
  emergencyContactName: z.string().nullish(),
  emergencyContactPhone: z.string().nullish(),
  note: z.string().optional(),
  teamId: z.number().nullable(),
  positionId: z.number().nullable(),
  isTeamLeader: z.boolean(),
  isDepartmentHead: z.boolean(),
  name: z.string(),
  nickname: z.string(),
  title: z.string(),
  email: z.string(),
  status: z.string(),
  hireDate: z.string(),
  company: z.string(),
  department: z.string(),
  team: z.string().nullable(),
  companyId: z.number(),
  departmentId: z.number(),
  accountStatus: z.string(),
})
export const statusText = (status: string) =>
  ({ active: '在職', on_leave: '留停', departed: '離職' })[status] ?? status
