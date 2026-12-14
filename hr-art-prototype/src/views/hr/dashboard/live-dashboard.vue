<script setup lang="ts">
import {computed, onMounted, ref, watch} from 'vue'
import {z} from 'zod'
import {request as backendRequest} from '@/api/hr/backend-core'
import {adminMay,adminMode,adminCall} from '@/api/admin'
function request<T>(schema:z.ZodType<T>,url:string){return adminMode?adminCall(schema,url.slice('/api/v1/'.length)):backendRequest(schema,url)}
import {today} from '@/api/hr/attendance-settings'
import {can} from '@/api/hr/permissions'
import {useHrStore} from '@/store/modules/hr'
import HrPageHeader from '../modules/hr-page-header.vue'
import HrAccessBoundary from '../modules/hr-access-boundary.vue'

const store=useHrStore()
const month=ref(today().slice(0,7))
const companyId=ref<number>(),departmentId=ref<number>()
const option=z.object({id:z.number(),name:z.string()})
const scopeOptions=z.object({companies:option.array(), departments:option.extend({company_id:z.number()}).array()})
const options=ref<z.infer<typeof scopeOptions>>(),optionsError=ref('')
async function loadOptions() {
  if (!adminMode) return
  try { options.value=await adminCall(scopeOptions,'dashboard/options');optionsError.value='' }
  catch(e) { optionsError.value=(e as Error).message }
}
onMounted(loadOptions)
const departments=computed(()=>options.value?.departments.filter(d=>!companyId.value||d.company_id===companyId.value)??[])
const recordQuery=computed(()=>({month:month.value,status:'pending',companyId:companyId.value,departmentId:departmentId.value}))
const dateCount=z.object({date:z.iso.date(),count:z.number().int()})
const peopleSchema=z.object({active:z.number(),probation:z.number(),hires:dateCount.array()})
const payrollSchema=z.object({generated:z.number(),confirmed:z.number(),net:z.number(),cost:z.number(),missing_cost:z.number()})
const attendanceSchema=z.object({days:dateCount.extend({kind:z.enum(['leave','shift','leavePending','shiftPending'])}).array()})
const people=ref<z.infer<typeof peopleSchema>>(),pay=ref<z.infer<typeof payrollSchema>>(),attendance=ref<z.infer<typeof attendanceSchema>>()
const busy=ref(false),error=ref('')
let sequence=0
async function load(){
  const id=++sequence
  busy.value=true; error.value=''; people.value=undefined;pay.value=undefined;attendance.value=undefined
  const params=new URLSearchParams({month:month.value})
  if(companyId.value)params.set('companyId',String(companyId.value))
  if(departmentId.value)params.set('departmentId',String(departmentId.value))
  const url=(part:string)=>'/api/v1/dashboard/'+part+'?'+params
  try {
    const [p,s,a]=await Promise.all([
      (adminMode?adminMay('people.view'):can(store.role,'people'))?request(peopleSchema,url('people')):undefined,
      (adminMode?adminMay('payroll.view'):can(store.role,'payroll'))?request(payrollSchema,url('payroll')):undefined,
      (adminMode?adminMay('attendance.view'):can(store.role,'attendance'))?request(attendanceSchema,url('attendance')):undefined
    ])
    if(sequence===id){people.value=p;pay.value=s;attendance.value=a}
  } catch(e){if(sequence===id)error.value=(e as Error).message}
  finally{if(sequence===id)busy.value=false}
}
watch([month,companyId,departmentId,()=>store.role],load,{immediate:true})
const names={leave:'請假',shift:'已排班',shiftPending:'排班待審',leavePending:'假單待審',hire:'到職'}
const events=computed(()=>[...(attendance.value?.days??[]),...(people.value?.hires??[]).map(d=>({...d,kind:'hire' as const}))])
const pending=(kind:string)=>events.value.filter(d=>d.kind===kind).reduce((sum,d)=>sum+d.count,0)
const days=computed(()=>{
  const [y,m]=month.value.split('-').map(Number)
  const length=new Date(y,m,0).getDate()
  return Array.from({length},(_,i)=>({day:i+1,date:month.value+'-'+String(i+1).padStart(2,'0')}))
})
const offset=computed(()=>new Date(month.value+'-01T12:00:00').getDay()+1)
</script>
<template><main class="hr-page">
  <HrPageHeader title="人事首頁">
    <div class="filters" :class="{ scoped: adminMode }">
    <el-select v-if="adminMode" v-model="companyId" clearable aria-label="統計公司" placeholder="全部授權公司" @change="departmentId=undefined"><el-option v-for="c in options?.companies" :key="c.id" :label="c.name" :value="c.id"/></el-select>
    <el-select v-if="adminMode" v-model="departmentId" clearable aria-label="統計部門" placeholder="全部授權部門"><el-option v-for="d in departments" :key="d.id" :label="d.name" :value="d.id"/></el-select>
    <el-date-picker v-model="month" type="month" value-format="YYYY-MM" :clearable="false" aria-label="統計月份"/>
    </div>
  </HrPageHeader>
  <el-alert v-if="optionsError" :title="optionsError" type="error"><el-button link @click="loadOptions">重新載入</el-button></el-alert>
  <HrAccessBoundary><section v-loading="busy">
  <el-alert v-if="error" type="error" :title="error" :closable="false"><el-button link @click="load">重新載入</el-button></el-alert>
  <div class="panels">
    <ArtStatsCard v-if="people" class="metric">
      <h2><ArtSvgIcon icon="ri:team-line" /> 人事概況</h2>
      <dl><dt>目前在職</dt><dd>{{people.active}} 人</dd><dt>其中試用中</dt><dd>{{people.probation}} 人</dd><dt>當月到職</dt><dd>{{pending('hire')}} 人</dd></dl>
    </ArtStatsCard>
    <ArtStatsCard v-if="pay" class="metric">
      <h2><ArtSvgIcon icon="ri:wallet-3-line" /> 薪資概況</h2>
      <dl><dt>已確認／已產生</dt><dd>{{pay.confirmed}}／{{pay.generated}} 筆</dd><dt>已確認應領總額</dt><dd>{{pay.net.toLocaleString()}} 元</dd><dt>已確認公司總費用</dt><dd>{{pay.missing_cost?'待核對':pay.cost.toLocaleString()+' 元'}}</dd></dl>
    </ArtStatsCard>
    <ArtStatsCard v-if="attendance" class="metric">
      <h2><ArtSvgIcon icon="ri:calendar-check-line" /> 本月待辦</h2>
      <dl><dt><RouterLink :to="{name:adminMode?'AdminRecords-leave-records':'HrLeaveReview',query:recordQuery}">假單待審</RouterLink></dt><dd>{{pending('leavePending')}} 筆</dd><dt><RouterLink :to="{name:adminMode?'AdminRecords-schedule-review':'HrScheduleReview',query:recordQuery}">排班待審</RouterLink></dt><dd>{{pending('shiftPending')}} 筆</dd></dl>
    </ArtStatsCard>
  </div>
  <el-card v-if="people || attendance" shadow="never"><h2>{{month}} 人事日曆</h2><div class="calendar-scroll"><div class="calendar">
    <b v-for="d in ['日','一','二','三','四','五','六']" :key="d">{{d}}</b>
    <div v-for="(d,i) in days" :key="d.date" :style="i===0?{gridColumnStart:offset}:{}" :class="{today:d.date===today()}"><strong>{{d.day}}</strong><small v-for="event in events.filter(e=>e.date===d.date)" :key="event.kind">{{names[event.kind]}} {{event.count}}</small></div>
  </div></div></el-card></section></HrAccessBoundary></main></template>
<style scoped>
.hr-page { min-width: 0; container-type: inline-size; }
.filters { display: grid; gap: 8px; width: 160px; }
.filters.scoped { width: min(100cqi, 510px); grid-template-columns: 1fr 1fr 150px; }
.filters :deep(.el-date-editor) { width: 100%; }
@container (max-width: 480px) {
  .filters.scoped { grid-template-columns: 1fr; }
}
.panels { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 215px), 1fr)); margin-bottom: 16px; }
.panels .metric { height: auto; padding: 16px; align-items: flex-start; min-width: 0; }
.metric h2 { display: flex; align-items: center; gap: 8px; }
.metric h2 :deep(svg) { color: var(--el-color-primary); }
.panels dl { font-size: 14px; }
.panels dd { overflow-wrap: anywhere; text-align: right; }
h2{font-size:17px;font-weight:600;margin:0 0 14px}dl{display:grid;grid-template-columns:1fr auto;gap:10px;margin:0}
dt{color:var(--el-text-color-secondary)}dd{margin:0;font-variant-numeric:tabular-nums;font-weight:600}
a{color:var(--el-color-primary)}.calendar-scroll{overflow-x:auto}.calendar{display:grid;grid-template-columns:repeat(7,minmax(78px,1fr));min-width:546px;gap:1px;background:var(--el-border-color-lighter)}
.calendar>b,.calendar>div{padding:8px 10px;background:var(--el-bg-color)}.calendar>b{color:var(--el-text-color-secondary);font-size:12px;text-align:center}
.calendar>div{min-height:66px}.calendar small{display:block;font-size:12px}.calendar .today{box-shadow:inset 0 0 0 1px var(--el-color-primary)}
</style>
