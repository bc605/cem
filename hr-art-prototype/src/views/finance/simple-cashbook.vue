<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { ElMessageBox } from 'element-plus'
import { z } from 'zod'
import { admin, adminCall, adminScope } from '@/api/admin'
import LegacyRegister from './admin-register.vue'

const base='finance/cashbook/'
const firms=computed(()=>[...new Map([...admin.value?.grants??[],...admin.value?.departmentGrants??[]]
 .filter(g=>g.permission==='cash.view').map(g=>[g.companyId,g.company??('公司 #'+g.companyId)] as const))])
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())
const company=ref<number>(), month=ref(today().slice(0,7)), page=ref(1), error=ref(''), info=ref(''), busy=ref(false)
const scope=(key:string,d:number|null=null)=>!!company.value&&adminScope(key,company.value,d)
const item=z.object({id:z.number(),name:z.string()})
const choice=z.object({accounts:item.extend({active:z.boolean()}).array(),subjects:item.extend({direction:z.string(),active:z.boolean()}).array(),departments:item.array(),canExport:z.boolean(),canBalance:z.boolean(),canReconcile:z.boolean(),canCompanyEntry:z.boolean(),canManageAccounts:z.boolean(),canManageSubjects:z.boolean()})
const row=z.object({id:z.number(),departmentId:z.number().nullable(),occurredOn:z.string(),direction:z.string(),amount:z.string(),description:z.string(),status:z.enum(['draft','posted','void']),version:z.number(),reversalOf:z.coerce.number().nullable(),reversed:z.boolean(),account:z.string(),subject:z.string()})
const listing=z.object({items:row.array(),income:z.string(),expense:z.string(),total:z.number()})
const options=ref<z.infer<typeof choice>>(), records=ref<z.infer<typeof listing>>()
const cash=reactive({accountId:0,subjectId:0,departmentId:0,occurredOn:today(),direction:'expense',amount:0,description:'',counterparty:'',reference:''})
const bank=reactive({name:'',kind:'bank',openedOn:today(),openingBalance:0})
const subject=reactive({name:'',direction:'expense'})
const recon=reactive({accountId:0,checkedOn:today(),actualBalance:0,reason:''})
const recorded=ref<string>(), difference=ref<string>()
const f=reactive({accountId:'',subjectId:'',departmentId:'',direction:''}), tab=ref('帳簿'), draft=ref(false)
const stateLabel={draft:'草稿',posted:'已入帳',void:'作廢'}
const receipt=z.object({id:z.number()})
const q=()=>{const s=new URLSearchParams({companyId:String(company.value),month:month.value});for(const [k,v] of Object.entries(f))if(v)s.set(k,v);return s}
const isCurrent=(id:number|undefined)=>company.value===id
let revision=0
async function load(reset=false){
 if(!company.value)return
 if(reset)page.value=1
 const token=++revision,qry=q();qry.set('page',String(page.value))
 try{
  const [a,b]=await Promise.all([adminCall(choice,base+'options?companyId='+company.value),adminCall(listing,base+'entries?'+qry)])
  if(token===revision){options.value=a;records.value=b}
 }catch(e){if(token===revision){error.value=(e as Error).message;records.value=undefined;options.value=undefined}}
}
watch(firms,x=>{if(!x.some(([id])=>id===company.value))company.value=x[0]?.[0]},{immediate:true})
watch(company,()=>{records.value=undefined;options.value=undefined;draft.value=false;recon.accountId=0;cash.accountId=0;cash.subjectId=0;cash.departmentId=0;Object.assign(f,{accountId:'',subjectId:'',departmentId:'',direction:''});void load(true)},{immediate:true})
watch(()=>cash.direction,()=>cash.subjectId=0)
watch([()=>recon.accountId,()=>recon.checkedOn],()=>{recorded.value=undefined;difference.value=undefined})
async function run(task:()=>Promise<unknown>,result:string,reload=false){
 if(busy.value)return
 busy.value=true;error.value='';info.value=''
 const current=company.value
 try{await task();if(isCurrent(current)){if(reload)await load();info.value=result}}
 catch(e){if(isCurrent(current))error.value=(e as Error).message}
 finally{busy.value=false}
}
const saveDraft=()=>run(async()=>{
 await adminCall(receipt,base+'entries',{...cash,companyId:company.value,departmentId:cash.departmentId||null})
 draft.value=false;cash.description='';cash.amount=0
},'草稿已儲存，未入帳',true)
const makeAccount=()=>run(async()=>{await adminCall(receipt,base+'accounts',{...bank,companyId:company.value});bank.name=''},'已新增戶頭',true)
const makeSubject=()=>run(async()=>{await adminCall(receipt,base+'subjects',{...subject,companyId:company.value});subject.name=''},'已新增科目',true)
const canDraft=computed(()=>scope('cash.direct')||!!options.value?.departments.some(d=>scope('cash.direct',d.id)))
async function decide(entry:z.infer<typeof row>,action:'confirm'|'void'|'reverse'){
 const title={confirm:'確認實收／實付',void:'作廢草稿',reverse:'沖正'}[action],current=company.value
 let value:string
 try {({value}=await ElMessageBox.prompt(action==='reverse'?'以今天沖正，只更正帳務，不會退款。請填原因。':'請核對單據並填寫原因。',title,{inputPattern:/\S/}))}
 catch{return}
 if(!isCurrent(current))return
 await run(()=>adminCall(receipt,base+'entries/'+entry.id+'/'+action,{expectedVersion:entry.version,reason:value,...(action==='reverse'?{occurredOn:today()}:{})}),title+'已完成',true)
}
const accountQuery=()=>new URLSearchParams({companyId:String(company.value),accountId:String(recon.accountId),cutoff:recon.checkedOn})
const readBalance=()=>run(async()=>{recorded.value=(await adminCall(z.object({closing:z.string()}),base+'balance?'+accountQuery())).closing},'已查餘額')
const reconcile=()=>run(async()=>{
 const x=await adminCall(z.object({recordedBalance:z.string(),difference:z.string()}),base+'reconciliations',{...recon,companyId:company.value})
 recorded.value=x.recordedBalance;difference.value=x.difference;recon.reason=''
},'已記錄對帳，未修改帳務')
const exportRows=()=>run(async()=>{
 const {csv}=await adminCall(z.object({csv:z.string()}),base+'export?'+q())
 const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'})),a=document.createElement('a')
 a.href=url;a.download='收支-'+month.value+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
},'已準備匯出')
</script>

<template>
<LegacyRegister v-if="!firms.length" kind="cash-records"/>
<section v-else class="cashbook">
 <h1>簡易收支記帳</h1><p>只記實收與實付。草稿不影響餘額；不是損益表。</p>
 <label>公司 <select v-model.number="company" :disabled="busy"><option v-for="[id,n] in firms" :key="id" :value="id">{{n}}</option></select></label>
 <p v-if="error" role="alert">{{error}}</p><p v-if="info" role="status">{{info}}</p>
 <nav class="line" aria-label="記帳工作區"><button v-for="t in ['帳簿','戶頭與科目','對帳']" :key="t" :aria-pressed="tab===t" @click="tab=t">{{t}}</button></nav>
 <template v-if="tab==='帳簿'">
  <form class="line" @submit.prevent="load(true)">
   <label>月份 <input v-model="month" type="month" required></label>
   <label>戶頭 <select v-model="f.accountId"><option value="">全部</option><option v-for="a in options?.accounts" :key="a.id" :value="String(a.id)">{{a.name}}</option></select></label>
   <label>部門 <select v-model="f.departmentId"><option value="">全部</option><option v-for="a in options?.departments" :key="a.id" :value="String(a.id)">{{a.name}}</option></select></label>
   <label>科目 <select v-model="f.subjectId"><option value="">全部</option><option v-for="a in options?.subjects" :key="a.id" :value="String(a.id)">{{a.name}}</option></select></label>
   <label>方向 <select v-model="f.direction"><option value="">全部</option><option value="income">收入</option><option value="expense">支出</option></select></label>
   <button type="submit">查詢</button>
  </form>
  <div class="line"><button v-if="canDraft" @click="draft=!draft">{{draft?'收起登錄':'新增草稿'}}</button><button v-if="options?.canExport" :disabled="busy" @click="exportRows">匯出 CSV</button></div>
  <form v-if="draft" class="line panel" @submit.prevent="saveDraft">
   <label>實際收付日 <input v-model="cash.occurredOn" type="date" required :max="today()"></label>
   <label>部門 <select v-model.number="cash.departmentId"><option :value="0">{{options?.canCompanyEntry?'公司':'請選擇'}}</option><option v-for="d in options?.departments" :key="d.id" :value="d.id">{{d.name}}</option></select></label>
   <label>戶頭 <select v-model.number="cash.accountId"><option disabled :value="0">請選擇</option><option v-for="a in options?.accounts.filter(o=>o.active)" :key="a.id" :value="a.id">{{a.name}}</option></select></label>
   <label>方向 <select v-model="cash.direction"><option value="income">收入</option><option value="expense">支出</option></select></label>
   <label>科目 <select v-model.number="cash.subjectId"><option disabled :value="0">請選擇</option><option v-for="a in options?.subjects.filter(o=>o.active&&o.direction===cash.direction)" :key="a.id" :value="a.id">{{a.name}}</option></select></label>
   <label>台幣 <input v-model.number="cash.amount" type="number" min="1" required></label>
   <label>摘要 <input v-model.trim="cash.description" maxlength="500" required></label>
   <label>往來對象 <input v-model.trim="cash.counterparty" maxlength="120"></label>
   <label>對帳參考號 <input v-model.trim="cash.reference" maxlength="120"></label>
   <button :disabled="busy||!cash.accountId||!cash.subjectId" type="submit">儲存草稿</button>
  </form>
  <p v-if="records">收入 NT$ {{records.income}} ｜ 支出 NT$ {{records.expense}} ｜ 共 {{records.total}} 筆</p>
  <div v-if="records?.items.length" class="grid"><table><thead><tr><th>日期／單號</th><th>戶頭／科目</th><th>摘要</th><th>台幣</th><th>狀態與操作</th></tr></thead>
   <tbody><tr v-for="e in records.items" :key="e.id"><td>{{e.occurredOn}} #{{e.id}}</td><td>{{e.account}}／{{e.subject}}</td><td>{{e.description}}</td><td>{{e.direction==='income'?'+':'−'}}{{e.amount}}</td><td>{{e.reversed?'已沖正':stateLabel[e.status]}} <span v-if="e.reversalOf">原單 #{{e.reversalOf}}</span>
    <button v-if="e.status==='draft'&&scope('cash.confirm',e.departmentId)" :disabled="busy" @click="decide(e,'confirm')">確認</button>
    <button v-if="e.status==='draft'&&scope('cash.direct',e.departmentId)" :disabled="busy" @click="decide(e,'void')">作廢</button>
    <button v-if="e.status==='posted'&&!e.reversed&&!e.reversalOf&&scope('cash.reverse',e.departmentId)" :disabled="busy" @click="decide(e,'reverse')">沖正</button>
   </td></tr></tbody></table></div>
  <p v-else-if="records">沒有收支紀錄。</p>
  <div v-if="records&&records.total>25" class="line"><button :disabled="page===1" @click="page--;load()">上一頁</button>第 {{page}} 頁<button :disabled="page*25>=records.total" @click="page++;load()">下一頁</button></div>
 </template>
 <template v-else-if="tab==='戶頭與科目'">
  <form v-if="options?.canManageAccounts" class="line panel" @submit.prevent="makeAccount">
   <label>戶頭名稱 <input v-model.trim="bank.name" required></label><label>類型 <select v-model="bank.kind"><option value="bank">銀行</option><option value="cash">現金</option></select></label><label>啟用日 <input v-model="bank.openedOn" type="date" required></label><label>期初台幣 <input v-model.number="bank.openingBalance" type="number" required></label><button :disabled="busy">新增戶頭</button>
  </form>
  <form v-if="options?.canManageSubjects" class="line panel" @submit.prevent="makeSubject">
   <label>科目名稱 <input v-model.trim="subject.name" required></label><label>方向 <select v-model="subject.direction"><option value="expense">支出</option><option value="income">收入</option></select></label><button :disabled="busy">新增科目</button>
  </form>
  <p>戶頭：{{options?.accounts.map(x=>x.name).join('、')||'尚無'}}</p><p>科目：{{options?.subjects.map(x=>x.name).join('、')||'尚無'}}</p>
 </template>
 <template v-else>
  <p v-if="!options?.canBalance">沒有完整餘額查閱權。</p>
  <form v-else class="line panel" @submit.prevent="reconcile">
   <label>戶頭 <select v-model.number="recon.accountId"><option disabled :value="0">請選擇</option><option v-for="a in options.accounts" :key="a.id" :value="a.id">{{a.name}}</option></select></label>
   <label>截止日 <input v-model="recon.checkedOn" type="date" required></label>
   <button type="button" :disabled="busy||!recon.accountId" @click="readBalance">查餘額</button><span v-if="recorded!==undefined">帳面 NT$ {{recorded}}</span>
   <template v-if="options.canReconcile"><label>實際台幣 <input v-model.number="recon.actualBalance" type="number" required></label><label>原因 <input v-model.trim="recon.reason" maxlength="500" required></label>
    <button :disabled="busy||!recon.accountId">記錄對帳</button><span v-if="difference!==undefined">差異 NT$ {{difference}}</span>
   </template>
  </form>
 </template>
</section>
</template>
<style scoped>
.cashbook{display:grid;gap:1rem;background:var(--el-bg-color);border-radius:8px;padding:1rem}.line{display:flex;flex-wrap:wrap;gap:10px;align-items:end}label{display:grid;gap:4px}.panel{padding:12px;border:1px solid var(--el-border-color)}input,button,select{padding:6px;color:inherit;background:inherit;border:1px solid var(--el-border-color);border-radius:4px}button[aria-pressed=true]{color:var(--el-color-primary);border-color:var(--el-color-primary)}[role=alert]{color:var(--el-color-danger)}.grid{overflow:auto}table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:8px;border-bottom:1px solid var(--el-border-color)}
</style>
