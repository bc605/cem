import {passwordHash} from '../src/employee-session.js'
import {randomBytes} from 'node:crypto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { unzipSync, strFromU8 } from 'fflate'
import { openDatabase } from '../src/db.js'
import { buildApp } from '../src/app.js'
import { migrate } from '../src/migrate.js'
import { publishedSlips, publicationDate } from '../src/payslips.js'
import { adjustment, calculate } from '../src/payroll-calc.js'
import { scheduledPayroll } from '../src/payroll.js'

test('月薪檢核、固定薪轉、結算與勾選元大匯出', async () => {
  process.env.APP_ENV = 'test'
  process.env.DEV_API_TOKEN = 'isolated-payroll-integration-test'
  delete process.env.DATABASE_URL
  delete process.env.PGLITE_DIR
  const db = await openDatabase()
  const app = buildApp(db)
  let adminCookie=''
  async function request(
    path: string,
    data?: object,
    method: 'GET' | 'POST' | 'PUT' = data ? 'POST' : 'GET',
    expected = 200
  ) {
    const response = await app.inject({
      method,
      url: '/api/v1/' + (path.startsWith('payroll/')?'admin/':'')+path,
      headers: path.startsWith('payroll/')?{cookie:adminCookie,'x-hr-request':'1'}:{ authorization: 'Bearer ' + process.env.DEV_API_TOKEN },
      payload: data
    })
    assert.equal(
      response.statusCode,
      expected,
      path + ' ' + (expected === response.statusCode ? '' : response.body.slice(0, 600))
    )
    return response.json()
  }
  async function legacyGroup(g: {name:string; starts:string; brackets:unknown[]}) {
    await db.query('INSERT INTO insurance_groups(name,starts,brackets) VALUES($1,$2,$3::jsonb)',[g.name,g.starts,JSON.stringify(g.brackets)])
  }
  const month = '2024-12'
  const comp = {
    payment: '現金+薪轉',
    regularSalary: 40000,
    transferAmount: 32000,
    bank: '元大商業銀行',
    account: '00123456789012',
    insuranceGroup: '測試投保',
    bracket: '一級'
  }
  const master = (id: string) => 'employees/' + id + '/compensation?starts=2024-12-01'
  const list = () => request('payroll/month?month=' + month)
  const exportArgs = (rows: object[]) => ({ month, rows, date: '2025-01-05', confirmMixed: true })
  try {
    await migrate(db)
    await db.exec(`INSERT INTO companies(code,name) VALUES('PAY','測試公司');
      INSERT INTO departments(company_id,code,name) VALUES(1,'PAY','測試部門');`)
    const pw=randomBytes(18).toString('hex')
    await db.query("INSERT INTO admin_accounts(id,login,password_hash,company_id) VALUES(71,'payroll-qa',$1,1)",[await passwordHash(pw)])
    await db.exec("INSERT INTO permission_groups(id,code,name) VALUES(71,'pay-qa','薪資驗收');INSERT INTO group_permissions SELECT 71,unnest(ARRAY['payroll.view','payroll.calculate','payroll.confirm','payroll.receipt','payroll.export','payroll.publish']); INSERT INTO admin_group_assignments(account_id,group_id,company_id,company_wide) VALUES(71,71,1,true)")
    const login=await app.inject({method:'POST',url:'/api/v1/admin/session/login',headers:{'x-hr-request':'1'},payload:{login:'payroll-qa',password:pw}})
    assert.equal(login.statusCode,200);adminCookie=String(login.headers['set-cookie']).split(';')[0]!
    for (const id of ['HIGH', 'LOW', 'EQUAL', 'CASH', 'BANK', 'MISSING']) {
      await db.query(
        "INSERT INTO employees(id,name,company_id,department_id,title,hire_date,employment_stage,national_id) VALUES($1,$1,1,1,'專員','2024-12-01','regular','A123456789')",
        [id]
      )
    }
    const estimateInput={laborBase:42000,healthBase:42000,pensionBase:42000,accidentRate:0.15}
    const estimatePath='employees/HIGH/compensation/estimate?date='
    const expectedFees={laborInsurance:1050,healthInsurance:651,employerLabor:3738,employerHealth:2032,employerPension:2520}
    assert.deepEqual(await request(estimatePath+'2026-12-01',estimateInput),expectedFees)
    assert.equal((await request(estimatePath+'2027-01-01',estimateInput)).laborInsurance,1092)
    await request(estimatePath+'2026-12-01',{...estimateInput,accidentRate:-1},'POST',422)
    await request(estimatePath+'2030-01-01',estimateInput,'POST',422)
    const savedFees=await request('employees/HIGH/compensation?starts=2026-12-01',{...estimateInput,premiumModel:'rates',employerHealth:999},'PUT')
    assert.equal(savedFees.employerHealth,2032)
    assert.equal((await request('employees/HIGH/compensation?date=2026-12-01')).laborInsurance,1050)
    assert.equal((await request('dashboard/people?month=2024-12')).hires[0].count,6)
    assert.equal((await request('dashboard/payroll?month=2024-12')).generated,0)
    assert.deepEqual((await request('dashboard/attendance?month=2024-12')).days,[])
    await request('dashboard/payroll?month=2024-13',undefined,'GET',422)
    assert.equal((await request('employees/HIGH/compensation?date=2027-01-01')).laborInsurance,1092)
    await request('employees/HIGH/compensation?starts=2027-02-01',{...comp,...estimateInput,insuranceStarts:'2027-02-28',premiumModel:'rates'},'PUT')
    const feb=(await calculate(db,'2027-02','HIGH',adjustment.parse({}))).result.sheet
    assert.deepEqual([feb.J,feb.AG,feb.AH],[3,109,651])
    const duty = {
      kind: 'duty',
      mode: 'fixed',
      start: '09:00',
      end: '18:00',
      breakStart: '12:00',
      breakMinutes: 60,
      week: Array(7).fill('rest'),
      dates: [],
      points: [],
      leaves: []
    }
    await db.query(
      "INSERT INTO attendance_settings(code,kind,name,starts,status,config) VALUES('WORK','duty','制度','2024-01-01','published',$1)",
      [JSON.stringify(duty)]
    )
    await db.exec(
      "INSERT INTO attendance_assignments(employee_id,duty_id,starts) SELECT id,(SELECT id FROM attendance_settings WHERE code='WORK'),hire_date FROM employees"
    )
    await legacyGroup({
      name: '測試投保',
      starts: '2024-01-01',
      brackets: [
        {
          level: '一級',
          labor: 0,
          health: 0,
          pensionBase: 32000,
          employerPension: 1920,
          employerLabor: 0,
          employerHealth: 0
        }
      ]
    })
    await request(master('HIGH'), { ...comp, transferAmount: null }, 'PUT', 422)
    for (const [id, fields] of Object.entries({
      HIGH: {},
      LOW: { regularSalary: 25000 },
      EQUAL: { regularSalary: 32000 },
      CASH: { payment: '現金' },
      BANK: { payment: '薪轉' }
    })) {
      await request(master(id), { ...comp, ...fields }, 'PUT')
    }
    await scheduledPayroll(db, '2025-01-01')
    await scheduledPayroll(db, '2025-01-02')
    const rows = await list()
    assert.equal(rows.length, 6)
    const line = (id: string) => rows.find((r: any) => r.snapshot.id === id)
    for (const [id, transfer, cash] of [
      ['HIGH', 32000, 8000],
      ['LOW', 25000, 0],
      ['EQUAL', 32000, 0],
      ['CASH', 0, 40000],
      ['BANK', 40000, 0]
    ]) {
      const s = line(String(id)).snapshot
      assert.deepEqual(s.issues, [])
      assert.deepEqual([s.transfer, s.cash], [transfer, cash])
    }
    assert.equal(publicationDate('2024-01', 31), '2024-02-29')
    assert.equal(publicationDate('2025-12', 10), '2026-01-10')
    await request('payroll/publication', { month, day: 10, asDefault: true })
    assert.equal((await request('payroll/publication?month=' + month)).date, '2025-01-10')
    assert.equal((await request('payroll/publication?month=2025-02')).defaultDay, 10)
    assert.equal((await request('payroll/employees/CASH/slips')).slips.length, 0)
    const bank = line('BANK')
    const fields = { P: 1200, O: 600, U: 100, AX: 2, AY: 1.5 }
    const changes = { ...bank.adjustments, fields, reason: '測試本期生日禮金、特休、加班與補正' }
    const edited = await request('payroll/preview', { month, id: 'BANK', changes })
    assert.equal(edited.sheet.Z, 42200)
    assert.equal(edited.sheet.AA, 42200)
    assert.equal(edited.breakdown.overtimePay, 500)
    assert.equal((await list()).find((r: any) => r.snapshot.id === 'BANK').snapshot.net, 40000)
    await request('payroll/recalculate', { month, id: 'BANK', hash: bank.hash, changes })
    await request('payroll/run', { month })
    const saved = (await list()).find((r: any) => r.snapshot.id === 'BANK')
    assert.deepEqual(saved.adjustments.fields, fields)
    assert.equal(saved.snapshot.net, 42200)
    const confirmed=()=>request('payroll/month?month='+month+'&confirmed=1')
    assert.deepEqual(await confirmed(),[])
    await request('payroll/export', exportArgs([{id:'BANK',hash:saved.hash}]),'POST',409)
    await request('payroll/settle', { month, rows: [{ id: 'BANK', hash: saved.hash }] })
    assert.deepEqual((await confirmed()).map((r:any)=>r.snapshot.id),['BANK'])
    assert.equal((await request('payroll/employees/BANK/slips')).slips.length, 0)
    await request(
      'payroll/recalculate',
      { month, id: 'BANK', hash: saved.hash, changes },
      'POST',
      409
    )
    const pick = (id: string) => ({ id, hash: line(id).hash })
    assert.ok(line('MISSING').snapshot.issues.length)
    await request('payroll/settle', { month, rows: [pick('HIGH'), pick('MISSING')] }, 'POST', 409)
    assert.ok(
      (await list()).filter((r: any) => r.snapshot.id !== 'BANK').every((r: any) => !r.settled)
    )
    await request('payroll/settle', { month, rows: [pick('HIGH'), pick('LOW'), pick('CASH')] })
    await request('payroll/cash-receipt', {
      month,
      id: 'CASH',
      hash: line('CASH').hash,
      date: '2025-01-05'
    })
    assert.equal((await publishedSlips(db, 'CASH', '2025-01-09')).length, 0)
    const slip = (await publishedSlips(db, 'CASH', '2025-01-10'))[0]!
    assert.equal(slip.cash, 40000)
    assert.equal(slip.hire, '2024-12-01')
    assert.equal(slip.paid, '2025-01-05')
    assert.equal((await request('payroll/employees/CASH/slips')).slips.length, 1)
    assert.equal((await request('payroll/employees/LOW/slips')).slips.length, 0)
    await request('payroll/publication', { month, day: 5, asDefault: false }, 'POST', 409)
    await request('payroll/reopen', { month, id: 'CASH', reason: '已付不得重開' }, 'POST', 409)
    await request('payroll/export', exportArgs([pick('CASH')]), 'POST', 409)
    await request(
      'payroll/export',
      { ...exportArgs([pick('HIGH')]), confirmMixed: false },
      'POST',
      409
    )
    const file = await request('payroll/export', exportArgs([pick('HIGH'), pick('LOW')]))
    const sheet = strFromU8(
      unzipSync(Buffer.from(file.content, 'base64'))['xl/worksheets/sheet1.xml']!
    )
    assert.match(sheet, />HIGH</)
    assert.match(sheet, />LOW</)
    assert.doesNotMatch(sheet, />BANK</)
    assert.match(sheet, />00123456789012</)
    assert.match(sheet, /SUM\(AC4:AV4\)/)
    assert.match(sheet, /r="AX4"[^>]*><f>AB4-AW4<\/f><v>32000</)
    assert.match(sheet, /r="AN4"[^>]*><v>8000</)
    assert.match(sheet, /r="AX5"[^>]*><f>AB5-AW5<\/f><v>25000</)
    assert.equal((await request('payroll/batches?month=' + month))[0].total, 57000)
    const copy = await request('payroll/file/' + file.id)
    assert.ok(Buffer.from(copy.content, 'base64').equals(Buffer.from(file.content, 'base64')))
    await request(
      master('LOW'),
      { ...comp, regularSalary: 25000, account: '00123456789013' },
      'PUT'
    )
    await request('payroll/file/' + file.id, undefined, 'GET', 409)
    await request('payroll/receipt', { batch: file.id, id: 'LOW', status: 'paid' })
    assert.equal((await request('payroll/employees/LOW/slips')).slips[0].transfer, 25000)
    await request(master('LOW'), { ...comp, regularSalary: 26000 }, 'PUT')
    const low = (await list()).find((r: any) => r.snapshot.id === 'LOW')
    const correction = {
      month,
      id: 'LOW',
      target: '2025-01',
      hash: low.currentHash,
      reason: '回溯調薪'
    }
    await request('payroll/corrections', correction)
    await request('payroll/corrections', correction, 'POST', 409)
    await scheduledPayroll(db, '2025-02-01')
    const next = (await request('payroll/month?month=2025-01')).find(
      (r: any) => r.snapshot.id === 'LOW'
    )
    assert.equal(next.snapshot.net, 27000)
    assert.equal(next.snapshot.corrections[0].amount, 1000)
    await request('payroll/export', exportArgs([pick('LOW')]), 'POST', 409)
    await request(master('EQUAL'), { ...comp, regularSalary: 33000 }, 'PUT')
    await request('payroll/settle', { month, rows: [pick('EQUAL')] }, 'POST', 409)
    await request(master('HIGH'), { ...comp, regularSalary: 41000 }, 'PUT')
    const changed = (await list()).find((r: any) => r.snapshot.id === 'HIGH')
    assert.equal(changed.delta, 1000)
    assert.equal(changed.snapshot.net, 40000)
    await request('payroll/receipt', { batch: file.id, id: 'HIGH', status: 'returned' })
    await request('payroll/export', exportArgs([pick('HIGH')]), 'POST', 409)
    await request('payroll/reopen', { month, id: 'HIGH', reason: '人事更正' })
    const revised = (await list()).find((r: any) => r.snapshot.id === 'HIGH')
    assert.equal(revised.snapshot.cash, 9000)
    assert.equal((await request('payroll/revisions?month=' + month + '&id=HIGH')).length, 1)
    const bankFile=await request('payroll/export',exportArgs([{id:'BANK',hash:saved.hash}]))
    await request('payroll/receipt',{batch:bankFile.id,id:'BANK',status:'returned'})
    assert.equal((await list()).find((r:any)=>r.snapshot.id==='BANK').transferStatus,'returned')
    const retryFile=await request('payroll/export',exportArgs([{id:'BANK',hash:saved.hash}]))
    assert.equal((await list()).find((r:any)=>r.snapshot.id==='BANK').transferStatus,'exported')
    await request('payroll/export',exportArgs([{id:'BANK',hash:saved.hash}]),'POST',409)
    const bankSheet=strFromU8(unzipSync(Buffer.from(bankFile.content,'base64'))['xl/worksheets/sheet1.xml']!)
    assert.match(bankSheet,/r="AX4"[^>]*><f>AB4-AW4<\/f><v>42200</)
    await request('payroll/receipt',{batch:retryFile.id,id:'BANK',status:'paid'})
    const issued=(await request('payroll/employees/BANK/slips')).slips[0]
    assert.equal(issued.net,42200);assert.equal(issued.overtime,2)
    assert.equal(issued.earnings['生日禮金'],1200);assert.equal(issued.deductions['缺卡'],100)
    assert.equal(issued.earnings['加班費'],500)
    assert.ok(!JSON.stringify(issued).includes(comp.account))
    const versionPath='employees/MISSING/compensation'
    const version=(day:string)=>request(versionPath+'/version?date='+day)
    const oldTier={...comp,insuranceGroup:'',payment:'現金',regularSalary:31000}
    await request(master('MISSING'),oldTier,'PUT')
    const previous=await version('2024-12-15')
    await legacyGroup({name:'第二費額表',starts:'2024-12-16',brackets:[
      {level:'二級',labor:310,health:500,pensionBase:40000,employerPension:2400,employerLabor:300,employerHealth:300}
    ]})
    const url=versionPath+'?starts=2024-12-16&revision='+previous.revision
    await request(url,{...oldTier,regularSalary:62000,bracket:'二級'},'PUT')
    await request(url,{...oldTier,regularSalary:100},'PUT',409)
    assert.deepEqual(await version('2024-12-15'),previous)
    const {result}=await calculate(db,month,'MISSING',adjustment.parse({}))
    assert.deepEqual(result.intervals.map(i=>[i.from,i.to,i.salary]),[
      ['2024-12-01','2024-12-15',31000],['2024-12-16','2024-12-31',62000]])
    assert.equal(result.items.labor,160)
    assert.equal(result.items.health,500)
    const hist=await request(versionPath+'/history')
    assert.equal(hist.length,2)
    assert.ok(hist[0].at && hist[0].actor)
    assert.equal(hist[0].details.bracket,'二級')

    // Synthetic full-month row; independently evaluated workbook formulas (12月薪資, row 6 family).
    await legacyGroup({name:'試算表對帳',starts:'2024-12-01',brackets:[
      {level:'一般',laborBase:42000,healthBase:42000,pensionBase:42000,advanceRate:0.025,
       labor:1050,health:651,employerLabor:3738,employerHealth:2032,employerPension:2520}
    ]})
    await db.query('UPDATE employees SET nickname=$1 WHERE id=$2', ['Aster', 'EQUAL'])
    await request(master('EQUAL'),{...comp,regularSalary:48000,meal:3000,attendanceBonus:2000,
      transferAmount:42000,insuranceGroup:'試算表對帳',bracket:'一般'},'PUT')
    const layout = await request('payroll/layout')
    assert.ok(!layout.some((group: {columns:{key:string}[]}) => group.columns.some(c => c.key === 'D')))
    assert.equal(adjustment.parse({fields:{D:'歷史值'}}).fields.D, '歷史值')
    const oldVersion=await request('employees/EQUAL/compensation/version?date=2024-12-31')
    assert.equal(oldVersion.insuranceDefaults.employerLabor,3738)
    assert.equal(oldVersion.insuranceDefaults.healthBase,42000)
    await request('payroll/groups',undefined,'GET',404)
    await request(master('EQUAL'),{...comp,regularSalary:48000,meal:3000,attendanceBonus:2000,
      transferAmount:42000,insuranceMode:'employee',insuranceGroup:'',bracket:'個人核定',laborBase:42000,healthBase:42000,pensionBase:42000,
      laborInsurance:1050,healthInsurance:651,employerLabor:3738,employerHealth:2032,employerPension:2520},'PUT')
    const sample=await calculate(db,month,'EQUAL',adjustment.parse({}))
    assert.deepEqual(Object.fromEntries(['C','D','L','M','W','X','BB','Z','AA','AB','AK','AN','AO'].map(k=>[k,sample.result.sheet[k]])),
      {C:'Aster',D:'',L:51000,M:53000,W:1050,X:651,BB:1701,Z:51299,AA:42000,AB:9299,AK:11,AN:10002,AO:61301})
    await request(master('EQUAL'),{...comp,insuranceGroup:'試算表對帳',bracket:'一般',insuranceStarts:'2024-12-22'},'PUT')
    const partial=await calculate(db,month,'EQUAL',adjustment.parse({}))
    assert.equal(partial.result.sheet.J,10)
    assert.equal(partial.result.sheet.AG,350)
    assert.equal(partial.result.sheet.AK,4)
    const workDates=['2024-12-02','2024-12-03']
    await db.query("UPDATE attendance_settings SET config=$1 WHERE code='WORK'",[JSON.stringify({...duty,dates:workDates.map(date=>({date,type:'work'}))})])
    await db.query("INSERT INTO attendance_settings(code,kind,name,starts,status,config) VALUES('CLOCK','point','測試點','2024-01-01','published','{}')")
    for (const [i,date] of workDates.entries()) {
      for (const [action,time] of [['in',i===0?'09:20':'09:10'],['out','18:00']]) {
        await db.query(`INSERT INTO attendance_punches(employee_id,work_date,action,duty_id,point_id,method,occurred_at)
          SELECT 'EQUAL',$1,$2,d.id,p.id,'manual',$3 FROM attendance_settings d,attendance_settings p WHERE d.code='WORK' AND p.code='CLOCK'`,[date,action,date+'T'+time+':00+08:00'])
      }
    }
    const office={...comp,regularSalary:43200,attendanceBonus:3000,insuranceAllowance:2000,latePolicy:'marketingOffice'}
    await request(master('EQUAL'),office,'PUT')
    const monthlySheet=async()=>(await calculate(db,month,'EQUAL',adjustment.parse({}))).result.sheet
    let officeSheet=await monthlySheet()
    assert.deepEqual([officeSheet.AV,officeSheet.T,officeSheet.R,officeSheet.Q],[30,0,3000,2000])
    await db.exec("UPDATE attendance_punches SET occurred_at='2024-12-03T09:20:00+08' WHERE employee_id='EQUAL' AND work_date='2024-12-03' AND action='in'")
    officeSheet=await monthlySheet()
    assert.deepEqual([officeSheet.AV,officeSheet.T,officeSheet.R],[40,30,0])
    await request(master('EQUAL'),{...office,latePolicy:'standard'},'PUT')
    assert.equal((await monthlySheet()).T,120)
  } finally {
    await app.close()
  }
})
