<script setup lang="ts">
import {ref,computed,watch} from 'vue'
import {useRoute} from 'vue-router'
import {portal,type CalendarDay} from '@/api/hr/portal'
import {signedIn} from '@/api/hr/session'
import {attendanceApi as api,today,dayNames,type PunchRow,type LogHeader} from '@/api/hr/attendance-settings'
import JournalEditor from '@/views/hr/attendance-management/journal-editor.vue'
import RecordDayDialog from '@/views/hr/attendance-management/record-day-dialog.vue'
import Paged from '@/views/hr/modules/hr-paged-list.vue'
const route=useRoute(),mode=computed(()=>route.name),month=ref(today().slice(0,7))
const person=signedIn.value!,punches=ref<PunchRow[]>([]),logs=ref<LogHeader[]>([]),days=ref<CalendarDay[]>([]),annual=ref<number>(),error=ref(''),busy=ref(false)
const names:Record<string,string>={...dayNames,unassigned:'無值班指派',unknown:'行事曆待更新'}
const detail=ref(false),editor=ref(false),date=ref(today())
function open(d:string){date.value=d;detail.value=true}
let version=0
async function load(){
 const n=++version;error.value='';busy.value=true
 try{
   if(mode.value==='EmployeeAnnual'){const v=await portal.annual();if(n===version)annual.value=v.days}
   else if(mode.value==='EmployeeCalendar'){const v=await portal.calendar(month.value);if(n===version)days.value=v}
   else if(mode.value==='EmployeeJournal'){const v=await api.logs(month.value,person.id);if(n===version)logs.value=v}
   else {const v=await api.punches(month.value,person.id);if(n===version)punches.value=v}
 }catch(e){if(n===version)error.value=(e as Error).message}finally{if(n===version)busy.value=false}
}
watch([month,mode],load,{immediate:true})
</script>
<template>
<div class="bar"><h1>{{route.meta.title}}</h1><input v-if="mode!=='EmployeeAnnual'" v-model="month" type="month" aria-label="月份"/></div>
<p v-if="error" role="alert">{{error}} <el-button link @click="load">重試</el-button></p>
<div v-else v-loading="busy">
<p v-if="mode==='EmployeeAnnual'" class="balance">可用特休 <strong>{{annual==null?'—':Number(annual.toFixed(2))}}</strong> 天</p>
<div v-else-if="mode==='EmployeeCalendar'" class="calendar"><article v-for="d in days" :key="d.date"><strong>{{d.date.slice(5)}} · {{'日一二三四五六'[new Date(d.date+'T12:00:00Z').getUTCDay()]}}</strong><span>{{names[d.kind]}}</span><small>{{d.holiday || d.duty}} {{d.hours}}</small></article></div>
<template v-else-if="mode==='EmployeeJournal'"><div class="bar"><input type="date" v-model="date" aria-label="日誌日期"/><el-button type="primary" @click="editor=true">撰寫工作日誌</el-button></div>
<Paged :rows="logs" v-slot="{pageRows}"><el-table :data="pageRows" empty-text="本月尚無日誌"><el-table-column prop="date" label="工作日"/><el-table-column label="狀態"><template #default="{row}">{{row.status==='returned'?'待補寫':'已提交'}}</template></el-table-column><el-table-column prop="reviewReason" label="退回理由"/><el-table-column label="操作"><template #default="{row}"><el-button v-if="row.status==='returned'" link @click="date=row.date;editor=true">補寫日誌</el-button><el-button link @click="open(row.date)">查看日誌</el-button></template></el-table-column></el-table></Paged></template>
<Paged v-else :rows="punches" v-slot="{pageRows}"><el-table :data="pageRows" empty-text="本月尚無打卡紀錄"><el-table-column prop="date" label="工作日"/><el-table-column label="打卡"><template #default="{row}">{{row.action==='in'?'上班':'下班'}} · {{new Date(row.at).toLocaleTimeString('zh-TW',{timeZone:'Asia/Taipei',hour:'2-digit',minute:'2-digit'})}}</template></el-table-column><el-table-column prop="point" label="打卡點"/><el-table-column label="操作"><template #default="{row}"><el-button link @click="open(row.date)">明細</el-button></template></el-table-column></el-table></Paged>
</div>
<JournalEditor v-model="editor" :employee="person" :date="date" @saved="load"/><RecordDayDialog v-model="detail" :employee-id="person.id" :name="person.name" :date="date"/>
</template>
<style scoped src="./portal.css"></style>
