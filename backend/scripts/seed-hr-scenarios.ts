import assert from 'node:assert/strict'
import { openDatabase, type SqlExecutor } from '../src/db.js'
import { migrate } from '../src/migrate.js'
import { calculate, adjustment } from '../src/payroll-calc.js'
import { publishedSlips } from '../src/payslips.js'
import { configSchema, storageKind, validateSetting, type Config, type Leave } from '../src/attendance-rules.js'
import { standardAnnual } from '../src/annual-entitlement.js'
import { newDutyOptions } from '../src/duty-options.js'

const companyCode = 'DEMO_SCENARIOS'
const start = '2026-09-01'
const actor = '示範人資'
const departments = ['營運服務','品牌行銷','產品研發']
const teams = ['客戶服務','門市營運','內容企劃','品牌設計','產品開發','品質驗證']
const positions = ['部門主管','客戶專員','營運組長','營運專員','行銷主管','企劃專員','設計組長','視覺設計師','研發主管','軟體工程師','測試組長','測試專員']
const names = ['陳知禾','林沐晴','周柏川','沈宥安','江予晨','簡可欣','郭思遠','方雨青','何景言','丁書庭','許映彤','羅品澄']
const nicks = ['Heidi','Mira','Beau','Ian','June','Kira','Sean','Iris','Jude','Theo','Yuna','Finn']
const journals = ['完成客服工單分類及交接','整理本週門市巡檢結果','完成活動文案初稿與校對','交付新版活動素材','完成訂單查詢功能調整','完成回歸測試與問題回報']
const workdays:string[] = []
for (let day=Date.UTC(2026,9,1); day<=Date.UTC(2026,11,31); day+=86400000) {
  const d=new Date(day)
  if (d.getUTCDay()>0 && d.getUTCDay()<6) workdays.push(d.toISOString().slice(0,10))
}
const profile = (i:number) => ({
  insuranceMode:'employee', bracket:'示範級距', insurer:'示範公司', laborBase:42000,healthBase:42000,pensionBase:42000,
  laborInsurance:1050,healthInsurance:651,employerLabor:3738,employerHealth:2032,employerPension:2520,
  pensionRate:i%3===2?2:0,dependents:i%3,advanceRate:0.025,
  payment:['現金','薪轉','現金+薪轉'][i%3], transferAmount:i%3===2?36000:null,
  bank:i%3?'示範銀行':'',account:i%3?'DEMO-ONLY-'+(i+1):'',
  regularSalary:39500+i*1500,probationSalary:37000+i*900,meal:3000,travel:i%2*500,attendanceBonus:2000
})

async function seed(tx:SqlExecutor) {
  const marker = await tx.query("SELECT id FROM audit_events WHERE entity_type='demo_seed' AND entity_id=$1",[companyCode])
  if(marker.length) return '已存在'
  async function id(sql:string,params:unknown[]) {
    const [row]=await tx.query<{id:number}>(sql+' RETURNING id',params)
    return row!.id
  }
  async function event(entity:string,key:string,action:string,date:string,after:object,before:object={},reason='示範資料'){
    await tx.query('INSERT INTO audit_events(actor,entity_type,entity_id,action,effective_date,occurred_at,before_summary,after_summary,reason) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9)',
      [actor,entity,key,action,date,date+'T09:00:00+08:00',JSON.stringify(before),JSON.stringify(after),reason])
  }
  const company=await id('INSERT INTO companies(code,name,seed_key) VALUES($1::text,$2,$1::text)',[companyCode,'【示範】晴禾服務'])
  const deps:number[]=[], units:number[]=[], jobs:number[]=[]
  for(const [i,n] of departments.entries()) deps.push(await id('INSERT INTO departments(company_id,code,name) VALUES($1,$2,$3)',[company,'DEMO_D'+i,n]))
  for(const [i,n] of teams.entries()) units.push(await id('INSERT INTO teams(department_id,code,name) VALUES($1,$2,$3)',[deps[Math.floor(i/2)],'DEMO_T'+i,n]))
  for(const [i,n] of positions.entries()) jobs.push(await id('INSERT INTO positions(code,name) VALUES($1,$2)',['SCN_JOB_'+i,'【示範】'+n]))
  async function setting(code:string,name:string,value:unknown) {
    const config=configSchema.parse(value)
    validateSetting({name,starts:start,ends:null,config},true)
    return id("INSERT INTO attendance_settings(code,kind,name,starts,status,config) VALUES($1,$2,$3,$4,'published',$5::jsonb)",
      ['SCN_'+code,storageKind(config),'【示範】'+name,start,JSON.stringify(config)])
  }
  const points:number[]=[]
  for(const [i,name] of ['總部辦公室','營運中心','研發辦公室'].entries()) points.push(await setting('POINT'+i,name,{
    kind:'point',methods:i===0?['ip','wifi']:['gps','wifi'],networks:i===0?['127.0.0.1/32']:[],ssids:['SCN-OFFICE-'+i],
    latitude:i===0?null:25.04+i/1000,longitude:i===0?null:121.52+i/1000,radius:i===0?null:150}))
  const members:{key:string;definitionId:number;name:string;rule:Leave}[]=[]
  for(const [category,name,limit,paid] of [['personal','事假',14,0],['sick','病假',30,50],['family','家庭照顧假',7,0],['annual','特休',null,100]] as const) {
    const rule:Leave={kind:'leave',category,unit:'hour',limitDays:limit,quotaPeriod:'year',bonus:'protect',bonusGraceDays:0,bands:[{upTo:null,paid}],notice:'',proof:''}
    const definitionId=await setting(category,name,rule)
    members.push({key:'SCN_'+category,definitionId,name,rule})
  }
  const groups:number[]=[], annual:number[]=[], duties:number[]=[]
  for(const [i,name] of ['辦公制度','門市制度'].entries()){
    groups.push(await setting('GROUP'+i,name+'假別',{kind:'leaveGroup',members:members.map(m=>i && m.rule.category==='sick'?{...m,rule:{...m.rule,bands:[{upTo:2,paid:100},{upTo:null,paid:50}]}}:m)}))
    annual.push(await id('INSERT INTO annual_rules(name,starts,config) VALUES($1,$2,$3::jsonb)',['【示範】'+(i?'曆年制':'週年制'),start,JSON.stringify({...standardAnnual,mode:i?'calendar':'anniversary'})]))
  }
  for(const [i,name] of ['標準日班','彈性日班','門市排班'].entries()){
    const opts=newDutyOptions()
    opts.flexMinutes=i===1?30:0
    opts.correction={...opts.correction,enabled:true,types:['in','out']}
    const config:Config={kind:'duty',mode:i===2?'scheduled':'fixed',start:'09:00',end:'18:00',breakStart:'12:00',breakMinutes:60,
      week:['regularOff','work','work','work','work','work','rest'],dates:i===2?workdays.map(date=>({date,type:'work'})):[],points:[],leaves:[],options:opts}
    duties.push(await setting('DUTY'+i,name,config))
  }
  const emp=(i:number)=>'SCN_'+String(i+1).padStart(3,'0')
  for(const [i,name] of names.entries()){
    const key=emp(i), di=Math.floor(i/4),ti=Math.floor(i/2), isManager=i%4===0
    const team=units[ti]!,dep=deps[di]!,job=jobs[i]!, duty=duties[ti===1?2:i%2]!, point=points[di]!,group=groups[ti===1?1:0]!,rule=annual[i%2]!
    await tx.query(`INSERT INTO employees(id,name,nickname,company_id,department_id,team_id,supervisor_id,title,position_id,
        hire_date,employment_stage,is_team_leader,is_department_head,email,birthday)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'regular',$11,$12,$13,$14)`,
      [key,name,nicks[i],company,dep,team,isManager?null:emp(i-i%4),'【示範】'+positions[i],job,'2025-03-03',i%2===0,isManager,key.toLowerCase()+'@example.invalid','1995-05-'+String(i+1).padStart(2,'0')])
    const org={companyId:company,departmentId:dep,teamId:team,positionId:job,status:'active',employmentStage:'regular',title:'【示範】'+positions[i]}
    await event('employee',key,'create','2025-03-03',{...org,name,employmentStage:i%3===1?'probation':'regular'})
    if(i%3===1) await event('employee',key,'update','2025-06-03',org,{...org,employmentStage:'probation'},'示範試用期轉正')
    const details=JSON.stringify(profile(i))
    await tx.query('INSERT INTO salary_versions(employee_id,starts,details) VALUES($1,$2,$3::jsonb)',[key,start,details])
    await tx.query('INSERT INTO salary_version_history(employee_id,starts,details,actor,changed_at) VALUES($1,$2,$3::jsonb,$4,$2::date)',[key,start,details,actor])
    await tx.query('INSERT INTO employee_compensation VALUES($1,$2::jsonb)',[key,details])
    await tx.query('INSERT INTO attendance_assignments(employee_id,duty_id,starts) VALUES($1,$2,$3)',[key,duty,start])
    await tx.query('INSERT INTO employee_attendance_access(employee_id,starts,points,leaves) VALUES($1,$2,$3,$4)',[key,start,[point],[group]])
    await tx.query('INSERT INTO employee_annual_rules(employee_id,starts,rule_id) VALUES($1,$2,$3)',[key,start,rule])
    await event('employee_attendance',key,'assign',start,{starts:start,points:[point],leaves:[group],annualId:rule,dutyId:duty,dutyEnds:null})
    for(const date of ['2026-11-10','2026-12-01']){
      const member=members[i%members.length]!
      const status=date==='2026-11-10'?'approved':['pending','approved','rejected'][i%3]
      await tx.query(`INSERT INTO attendance_leave_entries(employee_id,duty_id,leave_id,work_date,start_min,end_min,minutes,reason,status,created_at,member_key,member_name,member_rule)
        VALUES($1,$2,$3,$4,540,600,60,$5,$6,$7,$8,$9,$10::jsonb)`,[key,duty,group,date,'示範申請：'+member.name,status,date+'T08:00:00+08:00',member.key,member.name,JSON.stringify(member.rule)])
    }
    const punches=workdays.filter(d=>d<='2026-12-01').flatMap(d=>{
      const onLeave=d==='2026-11-10'||(d==='2026-12-01' && i%3===1)
      const arrival=onLeave?'10:00':d==='2026-12-01' && i%4===2?'09:18':'09:00'
      return ['in','out'].filter(a=>!(d==='2026-12-01' && a==='out' && i%4===3)).map(a=>({date:d,action:a,time:d+'T'+(a==='in'?arrival:'18:00')+':00+08:00'}))
    })
    await tx.query(`INSERT INTO attendance_punches(employee_id,work_date,action,duty_id,point_id,method,occurred_at)
      SELECT $1,p.date,p.action,$2,$3,'wifi',p.time FROM jsonb_to_recordset($4::jsonb) AS p(date date,action text,time timestamptz)`,[key,duty,point,JSON.stringify(punches)])
    for(const date of ['2026-10-30','2026-11-27','2026-12-01']){
      if(date==='2026-12-01' && i%4===3) continue
      await tx.query(`INSERT INTO attendance_work_logs(employee_id,work_date,completed,issues,next_step,attachments,actor,proxy_reason,submitted_at)
        VALUES($1,$2,$3,$4,$5,'[]'::jsonb,$1,'',$6)`,[key,date,journals[ti],i%2?'尚待主管確認交付順序':'','整理交付紀錄並追蹤進度',date+'T18:10:00+08:00'])
    }
    if(ti===1){
      for(const [j,status] of ['published','pending','draft','rejected'].entries()) await tx.query(`INSERT INTO employee_schedule_days(employee_id,duty_id,work_date,kind,status,reason,opinion)
        VALUES($1,$2,$3,'rest',$4,$5,$6)`,[key,duty,'2026-12-0'+(j+3),status,'示範門市輪休',status==='rejected'?'調整同日值班人力':''])
    }
    for(const month of ['2026-10','2026-11']){
      await tx.query('INSERT INTO payroll_periods(month) VALUES($1) ON CONFLICT DO NOTHING',[month])
      const adj=adjustment.parse({})
      let calc=await calculate(tx,month,key,adj)
      const confirm=i%3===0
      if(confirm && calc.result.exceptions.length){
        adj.reviewedAttendance=calc.result.attendanceHash
        adj.reason='示範人資已核對本期出勤'
        calc=await calculate(tx,month,key,adj)
      }
      if(confirm) assert.deepEqual(calc.result.issues,[])
      assert.ok(calc.result.net>0)
      const paid=confirm && month==='2026-10'
      await tx.query(`INSERT INTO payroll_lines(month,employee_id,draft,fingerprint,adjustments,settled,settled_hash,settled_at,cash_paid_on,cash_paid_by)
        VALUES($1,$2,$3::jsonb,$4,$5::jsonb,CASE WHEN $6 THEN $3::jsonb END,CASE WHEN $6 THEN $4 END,
        CASE WHEN $6 THEN $7::timestamptz END,$8::date,CASE WHEN $8::date IS NOT NULL THEN $9 END)`,
        [month,key,JSON.stringify(calc.result),calc.hash,JSON.stringify(adj),confirm,month==='2026-10'?'2026-11-03T10:00:00+08:00':'2026-12-01T10:00:00+08:00',paid?'2026-11-05':null,actor])
    }
  }
  await event('demo_seed',companyCode,'create','2026-12-01',{employees:names.length})
  return '新增完成'
}

const check=process.argv.includes('--check')
if(check){process.env.APP_ENV='test';delete process.env.PGLITE_DIR;delete process.env.DATABASE_URL}
else if(process.env.APP_ENV!=='development'||!process.env.PGLITE_DIR||process.env.DATABASE_URL) throw Error('僅供本機開發資料庫使用')
const db=await openDatabase()
try{
  if(check) await migrate(db)
  console.log(await db.transaction(seed))
  assert.equal(await db.transaction(seed),'已存在')
  for(const [key,sql] of Object.entries({
    employees:"SELECT count(*) FROM employees WHERE company_id=(SELECT id FROM companies WHERE code='DEMO_SCENARIOS')",
    punches:"SELECT count(*) FROM attendance_punches WHERE employee_id IN (SELECT id FROM employees WHERE company_id=(SELECT id FROM companies WHERE code='DEMO_SCENARIOS'))",
    leaves:"SELECT count(*) FROM attendance_leave_entries WHERE employee_id BETWEEN 'SCN_001' AND 'SCN_012'",
    logs:"SELECT count(*) FROM attendance_work_logs WHERE employee_id BETWEEN 'SCN_001' AND 'SCN_012'",
    schedules:"SELECT count(*) FROM employee_schedule_days WHERE employee_id BETWEEN 'SCN_001' AND 'SCN_012'",
    payroll:"SELECT count(*) FROM payroll_lines WHERE employee_id BETWEEN 'SCN_001' AND 'SCN_012'",
    confirmed:"SELECT count(*) FROM payroll_lines WHERE employee_id BETWEEN 'SCN_001' AND 'SCN_012' AND settled IS NOT NULL"})){
    console.log(key,(await db.query(sql))[0]!.count)
  }
  assert.ok((await publishedSlips(db,'SCN_001','2026-12-01')).some(s=>s.month==='2026-10'))
 }catch(error){console.error(error instanceof Error ? error.message : error);process.exitCode=1}
finally{await db.close()}
