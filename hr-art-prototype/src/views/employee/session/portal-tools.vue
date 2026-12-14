<script setup lang="ts">
import {ref,computed,watch} from 'vue'
import {useRoute} from 'vue-router'
import {ElMessage} from 'element-plus'
import {portal,stateLabels,type Publication,type RequestItem} from '@/api/hr/portal'
import {signedIn} from '@/api/hr/session'
import {attendanceApi,today} from '@/api/hr/attendance-settings'
import Paged from '@/views/hr/modules/hr-paged-list.vue'
const route=useRoute(),page=String(route.name),month=ref(String(route.query.month ?? today().slice(0,7)))
const type=({EmployeeInbox:'message',EmployeeAnnouncements:'announcement',EmployeeHandbook:'handbook'} as Record<string,string>)[page]
const posts=ref<Publication[]>([]),history=ref<RequestItem[]>([]),events=ref<Awaited<ReturnType<typeof portal.events>>>([]),feedback=ref<Awaited<ReturnType<typeof portal.feedback>>>([]),profile=ref<Awaited<ReturnType<typeof portal.profile>>>()
const preferences=ref<string[]>([]),categories=['審核結果','缺卡','職位','特休','薪資']
const profileLabels={id:'工號',name:'姓名',company:'公司',department:'部門',team:'組別',title:'職務',hire:'到職日',email:'公司信箱',phone:'電話'}
const reason=ref(''),date=ref(today()),time=ref('09:00'),action=ref('in'),busy=ref(false),loading=ref(false),error=ref(''),expanded=ref<number>()
const next=new Date(today().slice(0,7)+'-01T00:00:00Z');next.setUTCMonth(next.getUTCMonth()+1)
const first=next.toISOString().slice(0,10);next.setUTCMonth(next.getUTCMonth()+1,0)
const last=next.toISOString().slice(0,10)
if(page==='EmployeeRest')date.value=first
const withMonth=computed(()=>['EmployeeRequests','EmployeeEvents'].includes(page))
let generation=0
async function load(){
 const n=++generation;loading.value=true;error.value=''
 try{
  if(type){const v=await portal.news();if(n===generation)posts.value=v.filter(x=>x.kind===type)}
  else if(page==='EmployeeEvents'){const v=await portal.events(month.value);if(n===generation)events.value=v}
  else if(page==='EmployeeRequests'){const v=await portal.history(month.value);if(n===generation)history.value=v}
  else if(page==='EmployeeProfilePage')profile.value=await portal.profile()
  else if(page==='EmployeeFeedback')feedback.value=await portal.feedback()
  else if(page==='EmployeePreferences')preferences.value=(await portal.preferences()).categories
 }catch(e){if(n===generation)error.value=(e as Error).message}finally{if(n===generation)loading.value=false}
}
watch(month,load,{immediate:true})
async function perform(job:()=>Promise<unknown>,message?:string){
 if(busy.value)return;busy.value=true;error.value=''
 try{await job();if(message)ElMessage.success(message);await load()}catch(e){error.value=(e as Error).message}finally{busy.value=false}
}
function submit(){
 return perform(async()=>{
  if(page==='EmployeeRest')await attendanceApi.scheduleCreate({employeeId:signedIn.value!.id,kind:'rest',dates:[date.value],reason:reason.value})
  else if(page==='EmployeeCorrection')await portal.submit('corrections',{date:date.value,time:time.value,action:action.value,reason:reason.value})
  else if(page==='EmployeeFeedback')await portal.submit('feedback',{body:reason.value})
  else await portal.submit('preferences',{categories:preferences.value})
  reason.value=''
 },page==='EmployeePreferences'?'通知設定已儲存':'已送出')
}
function read(p:Publication){expanded.value=expanded.value===p.id?undefined:p.id;if(expanded.value&&!p.read)void perform(()=>portal.submit('publications/'+p.id+'/read',{ack:false}))}
</script>
<template>
<div class="bar"><h1>{{route.meta.title}}</h1><input v-if="withMonth" v-model="month" type="month" aria-label="查詢月份"/></div>
<p v-if="error" role="alert">{{error}} <el-button link @click="load">重新整理</el-button></p>
<section v-loading="loading">
<template v-if="type"><p v-if="!loading&&!error&&!posts.length">{{type==='handbook'?'公司尚未發布員工守則':type==='message'?'目前沒有站內信':'目前沒有已發布公告'}}</p>
<Paged :rows="posts" v-slot="{pageRows}"><article v-for="p in pageRows" :key="p.id" class="entry"><div class="row"><el-button link @click="read(p)">{{p.title}}</el-button><small>{{p.date}} · {{p.read?'已讀':'未讀'}}</small><el-tag v-if="p.requiresAck">{{p.acknowledged?'已簽收':'待簽收'}}</el-tag></div><div v-if="expanded===p.id"><p class="body">{{p.body}}</p><el-button v-if="p.requiresAck&&!p.acknowledged" :loading="busy" @click="perform(()=>portal.submit('publications/'+p.id+'/read',{ack:true}),'已簽收')">確認簽收</el-button></div></article></Paged></template>
<template v-else-if="page==='EmployeeEvents'"><p v-if="!loading&&!error&&!events.length">本月沒有通知</p><Paged :rows="events" v-slot="{pageRows}"><article v-for="(n,i) in pageRows" :key="i" class="entry"><small>{{n.category}} · {{n.date}}</small><div><RouterLink :to="{path:n.path,query:{month}}">{{n.title}}</RouterLink></div></article></Paged></template>
<Paged v-else-if="page==='EmployeeRequests'" :rows="history" v-slot="{pageRows}"><el-table :data="pageRows" empty-text="本月尚無申請"><el-table-column prop="date" label="日期"/><el-table-column label="申請"><template #default="{row}"><RouterLink v-if="row.kind==='expense'" :to="'/employee/requests/expenses/'+row.id">{{row.title}} #{{row.id}}</RouterLink><span v-else>{{row.title}}</span></template></el-table-column><el-table-column label="狀態"><template #default="{row}">{{stateLabels[row.status] ?? row.status}}</template></el-table-column><el-table-column label="操作"><template #default="{row}"><el-button v-if="row.kind==='leave'&&row.status==='pending'" link :disabled="busy" @click="perform(()=>attendanceApi.review(row.id,'withdrawn','本人撤回申請'),'已撤回')">撤回</el-button></template></el-table-column></el-table></Paged>
<dl v-else-if="page==='EmployeeProfilePage'&&profile"><template v-for="(label,key) in profileLabels" :key="key"><dt>{{label}}</dt><dd>{{profile[key]||'—'}}</dd></template></dl>
<form v-else-if="page==='EmployeePreferences'" @submit.prevent="submit"><p>登入帳號 · {{signedIn?.name}}（{{signedIn?.id}}）</p><fieldset><legend>顯示於工作通知</legend><el-checkbox-group v-model="preferences"><el-checkbox v-for="c in categories" :key="c" :value="c">{{c}}</el-checkbox></el-checkbox-group></fieldset><el-button :disabled="loading||!!error" :loading="busy" native-type="submit" type="primary">儲存設定</el-button></form>
<template v-else-if="page==='EmployeeFeedback'"><form @submit.prevent="submit"><label>意見內容<textarea v-model="reason" required maxlength="2000"/></label><el-button :loading="busy" native-type="submit" type="primary">送出意見</el-button></form><h2>我送出的意見</h2><Paged :rows="feedback" v-slot="{pageRows}"><article v-for="f in pageRows" :key="f.id" class="entry"><small>{{f.date}}</small><p class="body">{{f.body}}</p></article></Paged></template>
<form v-else-if="page==='EmployeeRest'||page==='EmployeeCorrection'" @submit.prevent="submit"><label>{{page==='EmployeeRest'?'排休日期（下個月）':'工作日期'}}<input v-model="date" type="date" :min="page==='EmployeeRest'?first:undefined" :max="page==='EmployeeRest'?last:today()" required/></label><template v-if="page==='EmployeeCorrection'"><label>補卡類型<select v-model="action"><option value="in">上班卡</option><option value="out">下班卡</option></select></label><label>打卡時間<input v-model="time" type="time" required/></label></template><label>申請原因<textarea v-model="reason" required maxlength="500"/></label><el-button :loading="busy" native-type="submit" type="primary">送出申請</el-button><RouterLink :to="{path:'/employee/requests/history',query:{month:date.slice(0,7)}}">我的申請紀錄</RouterLink></form>
</section>
</template>
<style scoped src="./portal.css"></style>
