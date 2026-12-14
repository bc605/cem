import type { RouteRecordRaw } from 'vue-router'
import { signedIn } from '@/api/hr/session'
const tools = () => import('@/views/employee/session/portal-tools.vue')
const records = () => import('@/views/employee/session/portal-attendance.vue')
const punch = () => import('@/views/employee/attendance/backend-attendance.vue')
export const employeePages = [
  { path:'/employee/home',name:'EmployeeHome',meta:{section:'首頁',title:'今日打卡'},component:() => import('@/views/employee/session/home.vue') },
  { path:'/employee/attendance',name:'EmployeeAttendancePortal',meta:{section:'出勤',title:'我的出勤與打卡紀錄'},component:records },
  { path:'/employee/attendance/schedule',name:'EmployeeCalendar',meta:{section:'出勤',title:'我的班表'},component:records },
  { path:'/employee/attendance/annual',name:'EmployeeAnnual',meta:{section:'出勤',title:'特休餘額'},component:records },
  { path:'/employee/attendance/journal',name:'EmployeeJournal',meta:{section:'出勤',title:'工作日誌'},component:records },
  { path:'/employee/requests/leave',name:'EmployeeLeave',meta:{section:'申請',title:'請假申請'},component:punch,props:{panel:'leave'} },
  { path:'/employee/requests/correction',name:'EmployeeCorrection',meta:{section:'申請',title:'補卡申請'},component:tools },
  { path:'/employee/requests/rest',name:'EmployeeRest',meta:{section:'申請',title:'排休申請',scheduled:true},component:tools },
  { path:'/employee/requests/expenses',name:'MyExpenses',meta:{section:'申請',title:'報銷申請'},component:()=>import('@/views/finance/claims.vue') },
  { path:'/employee/requests/history',name:'EmployeeRequests',meta:{section:'申請',title:'我的申請紀錄'},component:tools },
  { path:'/employee/notifications/inbox',name:'EmployeeInbox',meta:{section:'通知',title:'站內信'},component:tools },
  { path:'/employee/notifications/announcements',name:'EmployeeAnnouncements',meta:{section:'通知',title:'公告與待簽收'},component:tools },
  { path:'/employee/notifications/events',name:'EmployeeEvents',meta:{section:'通知',title:'工作通知'},component:tools },
  { path:'/employee/me/profile',name:'EmployeeProfilePage',meta:{section:'我的',title:'個人資料'},component:tools },
  { path:'/employee/me/slips',name:'EmployeePayslips',meta:{section:'我的',title:'薪資單'},component:()=>import('@/views/hr/employee-profile/employee-slips.vue'),props:()=>({ employeeId:signedIn.value!.id }) },
  { path:'/employee/me/handbook',name:'EmployeeHandbook',meta:{section:'我的',title:'員工守則'},component:tools },
  { path:'/employee/me/feedback',name:'EmployeeFeedback',meta:{section:'我的',title:'意見箱'},component:tools },
  { path:'/employee/me/settings',name:'EmployeePreferences',meta:{section:'我的',title:'帳戶與通知設定'},component:tools },
  { path:'/employee/me/team',name:'EmployeeTeam',meta:{section:'我的',title:'我的組員',team:true},component:()=>import('@/views/employee/session/team.vue') }
] satisfies RouteRecordRaw[]
