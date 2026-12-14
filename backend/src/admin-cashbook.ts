import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import type { Database, SqlExecutor } from './db.js'
import type { AdminIdentity } from './admin-scope.js'
import { adminWrite } from './admin-contract.js'
import { audit } from './audit.js'
import { ApiError } from './errors.js'
import { idSchema, paging } from './finance-scope.js'
import { may } from './admin-hr.js'
import { taipeiDate } from './probation.js'

const id=idSchema, date=z.iso.date(), name=z.string().trim().min(1).max(120), reason=z.string().trim().min(1).max(500)
const twd=z.number().int().min(-100000000000).max(100000000000), direction=z.enum(['income','expense'])
const period=z.object({companyId:id,month:z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),accountId:id.optional(),departmentId:id.optional(),subjectId:id.optional(),direction:direction.optional()})
const opposite=(d:string)=>d==='income'?'expense':'income'
const actor=(u:AdminIdentity)=>({actor:'admin:'+u.id})
const rights=(u:AdminIdentity,company:number)=>[...u.grants,...u.departmentGrants].filter(g=>g.companyId===company)
function need(u:AdminIdentity,key:string,c:number,d:number|null=null){if(!may(u,key,c,d))throw new ApiError(403,'沒有此範圍的帳務權限')}
async function active(tx:SqlExecutor,c:number){if(!(await tx.query("SELECT 1 FROM companies WHERE id=$1 AND status='active'",[c])).length)throw new ApiError(422,'公司未啟用')}
async function account(tx:SqlExecutor,c:number,a:number){const [r]=await tx.query<{active:boolean;start:string}>('SELECT active,opened_on::text AS start FROM simple_cash_accounts WHERE id=$1 AND company_id=$2',[a,c]);if(!r)throw new ApiError(404,'找不到戶頭');return r}
async function cashBalance(tx:SqlExecutor,a:number,d:string){
 const [r]=await tx.query<{closing:string}>("SELECT (a.opening_balance+coalesce(sum(CASE WHEN e.direction='income' THEN e.amount ELSE -e.amount END),0))::text AS closing FROM simple_cash_accounts a LEFT JOIN simple_cash_entries e ON e.account_id=a.id AND e.status='posted' AND e.occurred_on<=$2::date WHERE a.id=$1 GROUP BY a.id",[a,d]);return r!.closing
}
const scope=(key:string)=>"EXISTS(SELECT 1 FROM admin_effective_grants g WHERE g.account_id=$1 AND g.permission='"+key+"' AND g.company_id=e.company_id AND (g.department_id IS NULL OR g.department_id=e.department_id))"
const kind="(CASE WHEN e.reversal_of IS NULL THEN e.direction WHEN e.direction='income' THEN 'expense' ELSE 'income' END)"
const search=" FROM simple_cash_entries e JOIN simple_cash_accounts a ON a.id=e.account_id JOIN simple_cash_subjects s ON s.id=e.subject_id LEFT JOIN departments d ON d.id=e.department_id WHERE e.company_id=$2 AND e.occurred_on>=($3||'-01')::date AND e.occurred_on<($3||'-01')::date+interval '1 month' AND ($4::int IS NULL OR e.account_id=$4) AND ($5::int IS NULL OR e.department_id=$5) AND ($6::int IS NULL OR e.subject_id=$6) AND ($7::text IS NULL OR "+kind+"=$7) AND "+scope('cash.view')
const columns='SELECT e.id,e.department_id AS "departmentId",e.account_id AS "accountId",e.subject_id AS "subjectId",e.occurred_on::text AS "occurredOn",e.direction,e.description,e.counterparty,e.reference,e.amount::text,e.status,e.version,e.reversal_of AS "reversalOf",a.name AS account,s.name AS subject,d.name AS department,EXISTS(SELECT 1 FROM simple_cash_entries x WHERE x.reversal_of=e.id) AS reversed'
const net="coalesce(sum(CASE WHEN e.reversal_of IS NULL THEN e.amount ELSE -e.amount END) FILTER (WHERE e.status='posted' AND "+kind+"="
const queryArgs=(u:AdminIdentity,x:z.infer<typeof period>)=>[u.id,x.companyId,x.month,x.accountId??null,x.departmentId??null,x.subjectId??null,x.direction??null]
const cell=(v:unknown)=>{let s=String(v??'');if(/^\s*[=+\-@\t\r\n]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'}
export function registerCashbook(api:FastifyInstance, db:Database, who:(r:FastifyRequest)=>AdminIdentity){
 const p='/finance/cashbook'
 api.get(p+'/options',async r=>{
   const {companyId:c}=z.object({companyId:id}).parse(r.query),u=who(r)
   if(!rights(u,c).some(g=>['cash.view','bank.manage','subjects.manage','bank.use'].includes(g.permission)))throw new ApiError(403,'無查閱權')
   const [accounts,subjects,departments]=await Promise.all([
    db.query('SELECT id,name,kind,active,opened_on::text AS "openedOn" FROM simple_cash_accounts WHERE company_id=$1 ORDER BY name',[c]),
    db.query('SELECT id,name,direction,active FROM simple_cash_subjects WHERE company_id=$1 ORDER BY name',[c]),
    db.query<{id:number;name:string}>("SELECT id,name FROM departments WHERE company_id=$1 AND status='active' ORDER BY name",[c])
   ])
   return {accounts,subjects,departments:departments.filter(d=>may(u,'cash.view',c,d.id)),
     canCompanyEntry:may(u,'cash.direct',c,null),canBalance:may(u,'bank.balance',c,null),canReconcile:may(u,'cash.reconcile',c,null),
     canManageAccounts:may(u,'bank.manage',c,null),canManageSubjects:may(u,'subjects.manage',c,null),canExport:rights(u,c).some(g=>g.permission==='cash.export')}
 })
 api.post(p+'/accounts',async r=>{
   const x=z.strictObject({companyId:id,name,kind:z.enum(['bank','cash']),openedOn:date,openingBalance:twd}).parse(r.body)
   return adminWrite(db,r,async(tx,u)=>{
     need(u,'bank.manage',x.companyId);await active(tx,x.companyId)
     if(x.openedOn>taipeiDate())throw new ApiError(422,'啟用日不可在未來')
     const [a]=await tx.query<{id:number}>('INSERT INTO simple_cash_accounts(company_id,name,kind,opened_on,opening_balance) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id',[x.companyId,x.name,x.kind,x.openedOn,x.openingBalance])
     if(!a)throw new ApiError(409,'戶頭名稱已存在')
     await audit(tx,actor(u),'create','simple_cash_account',String(a.id),{},{companyId:x.companyId});return a
   })
 })
 api.post(p+'/subjects',async r=>{
   const x=z.strictObject({companyId:id,name,direction}).parse(r.body)
   return adminWrite(db,r,async(tx,u)=>{
     need(u,'subjects.manage',x.companyId);await active(tx,x.companyId)
     const [a]=await tx.query<{id:number}>('INSERT INTO simple_cash_subjects(company_id,name,direction) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id',[x.companyId,x.name,x.direction])
     if(!a)throw new ApiError(409,'科目名稱已存在')
     await audit(tx,actor(u),'create','simple_cash_subject',String(a.id),{},{companyId:x.companyId});return a
   })
 })
 api.get(p+'/entries',async r=>{
   const x=period.merge(paging).parse(r.query),u=who(r),a=queryArgs(u,x)
   if(!rights(u,x.companyId).some(g=>g.permission==='cash.view'))throw new ApiError(403,'無查閱權')
   const [items,[totals]]=await Promise.all([
     db.query(columns+search+' ORDER BY e.occurred_on DESC,e.id DESC LIMIT $8 OFFSET $9',[...a,x.pageSize,(x.page-1)*x.pageSize]),
     db.query("SELECT count(*)::int AS total,"+net+"'income'),0)::text AS income,"+net+"'expense'),0)::text AS expense"+search,a)
   ]);return {items,...totals}
 })
 api.get(p+'/export',async r=>{
   const x=period.parse(r.query),u=who(r)
   if(!rights(u,x.companyId).some(g=>g.permission==='cash.export')||!rights(u,x.companyId).some(g=>g.permission==='cash.view'))throw new ApiError(403,'無匯出權')
   const items=await db.query(columns+search+' AND '+scope('cash.export')+' ORDER BY e.occurred_on,e.id LIMIT 10001',queryArgs(u,x))
   if(items.length>10000)throw new ApiError(422,'請縮小匯出範圍')
   return {csv:'\ufeff'+[['日期','單號','戶頭','科目','方向','台幣','摘要','狀態','沖正原單'],...items.map(e=>[e.occurredOn,e.id,e.account,e.subject,e.direction==='income'?'流入':'流出',e.amount,e.description,e.status,e.reversalOf])].map(row=>row.map(cell).join(',')).join('\r\n')}
 })
 api.post(p+'/entries',async r=>{
   const x=z.strictObject({companyId:id,departmentId:id.nullable().default(null),accountId:id,subjectId:id,occurredOn:date,direction,amount:twd.positive(),description:reason,counterparty:z.string().max(120).default(''),reference:z.string().max(120).default('')}).parse(r.body)
   return adminWrite(db,r,async(tx,u)=>{
     for(const k of ['cash.view','cash.direct','bank.use'])need(u,k,x.companyId,x.departmentId)
     await active(tx,x.companyId)
     const a=await account(tx,x.companyId,x.accountId)
     if(!a.active||x.occurredOn<a.start||x.occurredOn>taipeiDate())throw new ApiError(422,'收付日不在戶頭有效期間')
     if(x.departmentId&&!(await tx.query("SELECT 1 FROM departments WHERE id=$1 AND company_id=$2 AND status='active'",[x.departmentId,x.companyId])).length)throw new ApiError(422,'部門不符')
     if(!(await tx.query("SELECT 1 FROM simple_cash_subjects WHERE id=$1 AND company_id=$2 AND direction=$3 AND active",[x.subjectId,x.companyId,x.direction])).length)throw new ApiError(422,'科目方向、公司或狀態不符')
     const [a1]=await tx.query<{id:number}>("INSERT INTO simple_cash_entries(company_id,department_id,account_id,subject_id,occurred_on,direction,amount,description,counterparty,reference,status,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'draft',$11) RETURNING id",[x.companyId,x.departmentId,x.accountId,x.subjectId,x.occurredOn,x.direction,x.amount,x.description,x.counterparty,x.reference,u.id])
     await audit(tx,actor(u),'create','simple_cash_entry',String(a1!.id),{},{status:'draft',companyId:x.companyId});return {id:a1!.id,version:1,status:'draft'}
   })
 })
 api.post(p+'/entries/:rowId/:operation',async r=>{
   const {rowId,operation}=z.object({rowId:id,operation:z.enum(['confirm','reverse','void'])}).parse(r.params)
   const x=z.strictObject({version:id,reason,occurredOn:date.optional()}).parse(r.body)
   return adminWrite(db,r,async(tx,u)=>{
     const [e]=await tx.query<{company_id:number;department_id:number|null;account_id:number;subject_id:number;occurred_on:string;status:string;version:number;direction:string;amount:string;reversal_of:number|null}>('SELECT company_id,department_id,account_id,subject_id,occurred_on::text,status,version,direction,amount::text,reversal_of FROM simple_cash_entries WHERE id=$1 FOR UPDATE',[rowId])
     if(!e||!may(u,'cash.view',e.company_id,e.department_id))throw new ApiError(404,'找不到收支單')
     need(u,{confirm:'cash.confirm',reverse:'cash.reverse',void:'cash.direct'}[operation],e.company_id,e.department_id)
     if(operation!=='void')need(u,'bank.use',e.company_id,e.department_id)
     if(x.version!==e.version)throw new ApiError(409,'資料已變更，請重整')
     if(operation==='reverse'){
       if(e.status!=='posted'||e.reversal_of!==null||!x.occurredOn||x.occurredOn<e.occurred_on||x.occurredOn>taipeiDate())throw new ApiError(422,'原單或沖正日期不符')
       const [a]=await tx.query<{id:number}>("INSERT INTO simple_cash_entries(company_id,department_id,account_id,subject_id,occurred_on,direction,amount,description,status,created_by,posted_by,posted_at,reversal_of) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'posted',$9,$9,now(),$10) ON CONFLICT(reversal_of) DO NOTHING RETURNING id",[e.company_id,e.department_id,e.account_id,e.subject_id,x.occurredOn,opposite(e.direction),e.amount,x.reason,u.id,rowId])
       if(!a)throw new ApiError(409,'原單已沖正')
       await tx.query('UPDATE simple_cash_entries SET version=version+1 WHERE id=$1',[rowId])
       await audit(tx,actor(u),'reverse','simple_cash_entry',String(a.id),{originalId:rowId},{companyId:e.company_id},x.reason);return a
     }
     if(e.status!=='draft')throw new ApiError(409,'此草稿已處理')
     if(operation==='confirm'&&(!(await account(tx,e.company_id,e.account_id)).active||!(await tx.query('SELECT 1 FROM simple_cash_subjects WHERE id=$1 AND active',[e.subject_id])).length))throw new ApiError(409,'戶頭或科目已停用')
     const status=operation==='confirm'?'posted':'void'
     await tx.query("UPDATE simple_cash_entries SET status=$2,version=version+1,posted_at=CASE WHEN $2='posted' THEN now() END,posted_by=CASE WHEN $2='posted' THEN $3::int END WHERE id=$1",[rowId,status,u.id])
     await audit(tx,actor(u),operation,'simple_cash_entry',String(rowId),{status:e.status},{status,companyId:e.company_id},x.reason);return {id:rowId,status,version:e.version+1}
   })
 })
 api.get(p+'/balance',async r=>{
   const x=z.object({companyId:id,accountId:id,cutoff:date}).parse(r.query)
   need(who(r),'bank.balance',x.companyId)
   const a=await account(db,x.companyId,x.accountId)
   if(x.cutoff<a.start||x.cutoff>taipeiDate())throw new ApiError(422,'日期超出戶頭有效期間')
   return {closing:await cashBalance(db,x.accountId,x.cutoff)}
 })
 api.get(p+'/reconciliations',async r=>{
   const x=z.object({companyId:id,accountId:id}).parse(r.query),u=who(r)
   need(u,'cash.reconcile',x.companyId);need(u,'bank.balance',x.companyId);await account(db,x.companyId,x.accountId)
   return {items:await db.query('SELECT id,checked_on::text AS "checkedOn",recorded_balance::text AS "recordedBalance",actual_balance::text AS "actualBalance",(actual_balance-recorded_balance)::text AS difference,reason FROM simple_cash_reconciliations WHERE company_id=$1 AND account_id=$2 ORDER BY id DESC LIMIT 100',[x.companyId,x.accountId])}
 })
 api.post(p+'/reconciliations',async r=>{
   const x=z.strictObject({companyId:id,accountId:id,checkedOn:date,actualBalance:twd,reason}).parse(r.body)
   return adminWrite(db,r,async(tx,u)=>{
     need(u,'cash.reconcile',x.companyId);need(u,'bank.balance',x.companyId)
     const a=await account(tx,x.companyId,x.accountId)
     if(x.checkedOn<a.start||x.checkedOn>taipeiDate())throw new ApiError(422,'日期超出戶頭有效期間')
     const recordedBalance=await cashBalance(tx,x.accountId,x.checkedOn),difference=(BigInt(x.actualBalance)-BigInt(recordedBalance)).toString()
     const [a1]=await tx.query<{id:number}>('INSERT INTO simple_cash_reconciliations(company_id,account_id,checked_on,recorded_balance,actual_balance,reason,checked_by) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id',[x.companyId,x.accountId,x.checkedOn,recordedBalance,x.actualBalance,x.reason,u.id])
     await audit(tx,actor(u),'reconcile','simple_cash_account',String(x.accountId),{},{companyId:x.companyId,reconciliationId:a1!.id},x.reason)
     return {id:a1!.id,recordedBalance,difference}
   })
 })
}
