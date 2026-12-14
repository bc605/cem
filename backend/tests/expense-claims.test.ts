import { mkdtemp, cp, rm } from 'node:fs/promises'
import { join, resolve, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { deliverOfficeNotices } from '../src/office-operations.js'
import { scheduleRenewals } from '../src/service-assets.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { openDatabase } from '../src/db.js'
import { buildApp } from '../src/app.js'
import { migrate } from '../src/migrate.js'
import { passwordHash } from '../src/employee-session.js'

for (const formal of [false, true])
  test((formal ? '正式管理員' : '舊版相容') + '：主檔、報銷補件、部門範圍及核准競態', async () => {
    process.env.APP_ENV = 'test'
    process.env.AUTH_MODE = formal ? 'admin' : 'employee'
    delete process.env.DATABASE_URL
    delete process.env.PGLITE_DIR
    const temporary = formal ? await mkdtemp(join(tmpdir(), 'crm-period-')) : null
    if (temporary) process.env.PGLITE_DIR = join(temporary, 'source')
    let complete = false
    const db = await openDatabase(),
      app = buildApp(db)
    try {
      await migrate(db)
      await db.exec(`INSERT INTO companies(id,code,name) VALUES(11,'C11','測試公司');
   INSERT INTO departments(id,company_id,code,name) VALUES(12,11,'D12','營運'),(13,11,'D13','工程');
   INSERT INTO employees(id,company_id,department_id,name,email,hire_date) VALUES
   ('A',11,12,'申請人','a@example.test','2020-01-01'),('F',11,13,'財務','f@example.test','2020-01-01'),('S',11,13,'其他員工','s@example.test','2020-01-01');
`)
      const pw = 'fixture-expense-password'
      await db.query(
        'INSERT INTO employee_credentials(employee_id,password_hash) SELECT id,$1 FROM employees',
        [await passwordHash(pw)]
      )
      await db.exec(`   INSERT INTO employee_access_grants(employee_id,permission,company_id,department_id) VALUES('A','expense.allocate',11,13);
   INSERT INTO employee_access_grants(employee_id,permission,company_id) SELECT 'F',p,11 FROM unnest(ARRAY['master.view','master.manage','expense.view','expense.approve','expense.return','attachments.read']) p;`)
      if (formal) {
        await db.query(
          "INSERT INTO admin_accounts(id,login,password_hash,company_id) VALUES(91,'reviewer',$1,11),(92,'local',$1,11)",
          [await passwordHash(pw)]
        )
        await db.exec(`INSERT INTO permission_groups(id,code,name) VALUES(91,'review','審核');
        INSERT INTO group_permissions SELECT 91,unnest(ARRAY['master.view','master.manage','expense.view','expense.approve','expense.return','attachments.read']);
        INSERT INTO admin_group_assignments(id,account_id,group_id,company_id,company_wide) VALUES(91,91,91,11,true),(92,92,91,11,false);
        INSERT INTO admin_assignment_departments(assignment_id,company_id,department_id) VALUES(92,11,12);`)
      }
      const adminCookie = async (login: string) => {
        const r = await app.inject({
          method: 'POST',
          url: '/api/v1/admin/session/login',
          headers: { 'x-hr-request': '1' },
          payload: { login, password: pw }
        })
        assert.equal(r.statusCode, 200, r.body)
        return String(r.headers['set-cookie']).split(';')[0]!
      }
      const cookie = async (email: string) => {
        const r = await app.inject({
          method: 'POST',
          url: '/api/v1/session/login',
          headers: { 'x-hr-request': '1' },
          payload: { email: email + '@example.test', password: pw }
        })
        assert.equal(r.statusCode, 200)
        return String(r.headers['set-cookie']).split(';')[0]!
      }
      const a = await cookie('a'),
        f = formal ? await adminCookie('reviewer') : await cookie('f'),
        local = formal ? await adminCookie('local') : '',
        s = await cookie('s')
      function api(
        c: string,
        path: string,
        method: 'GET' | 'POST' | 'PATCH' = 'GET',
        body?: object,
        key?: string
      ) {
        return app.inject({
          method,
          url: '/api/v1/' + (formal && (c === f || c === local) ? 'admin/' : '') + path,
          headers: { cookie: c, 'x-hr-request': '1', ...(key ? { 'idempotency-key': key } : {}) },
          payload: body
        })
      }
      assert.deepEqual((await api(a, 'crm-options')).json().manageableCompanies, [])
      assert.deepEqual(
        (await api(f, 'crm-options')).json().manageableCompanies.map((c: { id: number }) => c.id),
        [11]
      )
      const customer = await api(f, 'customers', 'POST', { name: '客戶甲', companyId: 11 })
      assert.equal(customer.statusCode, 201, customer.body)
      const project = {
        name: '春季活動',
        companyId: 11,
        departmentId: 13,
        customerId: customer.json().id
      }
      const p = await api(f, 'projects', 'POST', project)
      assert.equal(p.statusCode, 201, p.body)
      assert.equal((await api(a, 'projects', 'POST', project)).statusCode, 403)
      if (formal) {
        assert.equal((await api(local, 'projects')).json().total, 0)
        assert.equal((await api(local, 'projects/' + p.json().id)).statusCode, 404)
        assert.equal((await api(local, 'projects', 'POST', project)).statusCode, 403)
      }
      const line = {
        category: '交通',
        summary: '外勤',
        amount: '10000.01',
        allocations: [
          { departmentId: 12, projectId: null, amount: '7000.00' },
          { departmentId: 13, projectId: p.json().id, amount: '3000.01' }
        ]
      }
      const input = {
        expenseDate: '2026-12-01',
        paymentType: 'advance',
        payee: '申請人',
        currency: 'TWD',
        lines: [line],
        evidenceIds: []
      }
      const created = await api(a, 'expense-claims', 'POST', input)
      assert.equal(created.statusCode, 201, created.body)
      const path = 'expense-claims/' + created.json().id
      assert.equal((await api(f, path)).statusCode, 404)
      assert.equal(
        (await api(a, path + '/actions/submit', 'POST', { version: 1 }, 'missing')).statusCode,
        422
      )
      const proof = await api(a, path + '/evidence', 'POST', {
        version: 1,
        name: '票據.pdf',
        data: Buffer.from('%PDF-fixture').toString('base64')
      })
      assert.equal(proof.statusCode, 200, proof.body)
      const submit = () => api(a, path + '/actions/submit', 'POST', { version: 2 }, 'first')
      const sent = await submit()
      assert.equal(sent.statusCode, 200, sent.body)
      assert.deepEqual((await submit()).json(), sent.json())
      assert.equal(
        (await api(a, path + '/actions/submit', 'POST', { version: 3 }, 'first')).statusCode,
        409
      )
      assert.equal((await api(s, path)).statusCode, 404)
      assert.equal((await api(s, path + '/evidence/' + proof.json().id)).statusCode, 404)
      assert.equal((await api(f, path + '/actions/return', 'POST', { version: 3 })).statusCode, 422)
      assert.equal(
        (await api(f, path + '/actions/return', 'POST', { version: 3, reason: '請補上回程憑證' }))
          .statusCode,
        200
      )
      const second = await api(a, path + '/evidence', 'POST', {
        version: 4,
        name: '回程.pdf',
        data: Buffer.from('%PDF-return').toString('base64')
      })
      assert.equal(second.statusCode, 200, second.body)
      const change = { ...input, evidenceIds: [proof.json().id, second.json().id], version: 5 }
      line.allocations[0]!.amount = '6999.99'
      assert.equal((await api(a, path, 'PATCH', change)).statusCode, 200)
      assert.equal(
        (await api(a, path + '/actions/submit', 'POST', { version: 6 }, 'unbalanced')).statusCode,
        422
      )
      line.allocations[0]!.amount = '7000.00'
      assert.equal((await api(a, path, 'PATCH', { ...change, version: 6 })).statusCode, 200)
      const resent = await api(a, path + '/actions/submit', 'POST', { version: 7 }, 'second')
      assert.equal(resent.statusCode, 200, resent.body)
      if (formal) {
        assert.equal((await api(local, 'expense-claims?view=finance')).json().total, 0)
        assert.equal((await api(local, path)).statusCode, 404)
        assert.equal((await api(local, path + '/evidence/' + proof.json().id)).statusCode, 404)
        assert.equal(
          (await api(local, path + '/actions/approve', 'POST', { version: 8 })).statusCode,
          404
        )
        await db.exec("UPDATE admin_accounts SET employee_id='A' WHERE id=91")
        assert.equal((await api(f, path + '/actions/approve', 'POST', { version: 8 })).statusCode, 403)
        await db.exec('UPDATE admin_accounts SET employee_id=NULL WHERE id=91')
      }
      const approve = () => api(f, path + '/actions/approve', 'POST', { version: 8 })
      const results = await Promise.all([approve(), approve()])
      assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 409])
      const approved = (await api(a, path)).json()
      if (formal) {
        await db.exec(
          "INSERT INTO group_permissions SELECT 91,unnest(ARRAY['finance.post','finance.pay','bank.view','bank.manage','bank.reconcile'])"
        )
        await db.exec("INSERT INTO group_permissions VALUES(91,'books.manage')")
        for (const subject of ['expense', 'revenue', 'fee']) {
          const mapping = await api(
            f,
            'book-cash-classes',
            'POST',
            { companyId: 11, subject, classification: 'operating' },
            'class-' + subject
          )
          assert.equal(mapping.statusCode, 200, mapping.body)
        }
        const post = (body: object, key: string) => api(f, path + '/post', 'POST', body, key)
        const request = { version: approved.version, date: '2026-12-31' }
        const bankForm = {
          companyId: 11,
          currency: 'TWD',
          name: '營運與工程共用帳戶',
          opening: '50000.00',
          opened: '2026-12-01',
          departments: [12, 13]
        }
        const account = await api(f, 'bank-accounts', 'POST', bankForm, 'account')
        assert.equal(account.statusCode, 200, account.body)
        const bankId = account.json().id,
          bankPath = 'bank-accounts/' + bankId
        const readBank = async () => (await api(f, bankPath)).json()
        const state = async () => (await api(a, path)).json()
        assert.equal((await api(local, path + '/post', 'POST', request, 'restricted')).statusCode, 404)
        assert.equal((await api(local, bankPath)).statusCode, 404)
        await db.exec(
          "UPDATE finance_periods SET closed=true WHERE company_id=11 AND month='2026-12-01'"
        )
        assert.equal((await post(request, 'posting')).statusCode, 409)
        await db.exec('UPDATE finance_periods SET closed=false WHERE company_id=11')
        const posted = await post(request, 'posting')
        assert.equal(posted.statusCode, 200, posted.body)
        assert.deepEqual((await post(request, 'posting')).json(), posted.json())
        assert.equal((await post({ ...request, date: '2026-12-30' }, 'posting')).statusCode, 409)
        assert.equal((await state()).outstanding, '10000.01')
        assert.equal((await readBank()).account.balance, '50000.00')
        assert.equal(
          (
            await api(
              f,
              path + '/pay',
              'POST',
              {
                version: posted.json().version,
                date: '2027-01-05',
                amount: '10000.02',
                accountId: bankId
              },
              'excess'
            )
          ).statusCode,
          422
        )
        let claimVersion = posted.json().version
        const events = [
          ['2026-12-31', '4000.00', '6000.01', '46000.00', 'partial', '2800.00', '1200.00'],
          ['2027-01-05', '6000.01', '0.00', '39999.99', 'settled', '4200.00', '1800.01']
        ] as const
        for (const [date, amount, outstanding, balance, status, deptA, deptB] of events) {
          if (date === '2027-01-05') {
            const change = await api(f, 'book-cash-classes', 'POST',
              { companyId: 11, subject: 'expense', classification: 'investing' }, 'test-investing')
            assert.equal(change.statusCode, 200, change.body)
          }
          const body = { date, amount, version: claimVersion, accountId: bankId }
          const pay = () => api(f, path + '/pay', 'POST', body, 'pay-' + date)
          const [p, retry] = await Promise.all([pay(), pay()])
          assert.equal(p.statusCode, 200, p.body)
          assert.deepEqual(retry.json(), p.json())
          claimVersion = p.json().version
          const current = await state()
          assert.deepEqual(
            [current.outstanding, current.postingStatus, current.settlementStatus],
            [outstanding, 'posted', status]
          )
          assert.equal((await readBank()).account.balance, balance)
          const journal = (await api(f, path + '/ledger'))
            .json()
            .entries.filter((e: { id: number }) => e.id === p.json().voucherId)
          assert.deepEqual(
            journal.map((e: { department: string; amount: string; debit: string; credit: string }) => [
              e.department,
              e.amount,
              e.debit,
              e.credit
            ]),
            [
              ['營運', deptA, '應付帳款', '銀行存款'],
              ['工程', deptB, '應付帳款', '銀行存款']
            ]
          )
        }
        const bankInfo = await readBank(),
          lines = events.map(([date, amount]) => ({ date, amount, reference: 'TX-' + date }))
        const batch = { version: bankInfo.account.version, lines }
        assert.equal((await api(f, bankPath + '/preview', 'POST', batch)).json().rows.length, 2)
        assert.equal((await readBank()).lines.length, 0)
        const imported = await api(f, bankPath + '/import', 'POST', batch, 'import')
        assert.equal(imported.statusCode, 200, imported.body)
        assert.deepEqual(
          (await api(f, bankPath + '/import', 'POST', batch, 'import')).json(),
          imported.json()
        )
        const after = await readBank()
        assert.ok(
          (
            await api(
              f,
              bankPath + '/import',
              'POST',
              { ...batch, version: after.account.version },
              'same-file'
            )
          )
            .json()
            .rows.every((r: { duplicate: boolean }) => r.duplicate)
        )
        const match = async (action: string, lineId: number, paymentId: number, reason = '') =>
          api(
            f,
            bankPath + '/' + action,
            'POST',
            { version: (await readBank()).account.version, lineId, paymentId, reason },
            action + '-' + lineId + '-' + paymentId + '-' + reason
          )
        assert.equal((await match('match', after.lines[0].id, after.payments[1].id)).statusCode, 422)
        for (const line of after.lines) {
          const payment = after.payments.find((p: { amount: string }) => p.amount === line.amount)
          const paired = await match('match', line.id, payment.id)
          assert.equal(paired.statusCode, 200, paired.body)
        }
        assert.ok((await readBank()).lines.every((l: { paymentId: number }) => l.paymentId))
        assert.equal(
          (await match('unmatch', after.lines[0].id, after.payments[0].id, '重新核對')).statusCode,
          200
        )
        assert.equal(
          (await match('match', after.lines[0].id, after.payments[0].id, '重配')).statusCode,
          200
        )
        assert.equal((await readBank()).history.length, 3)
        assert.equal((await readBank()).account.balance, '39999.99')
        assert.equal((await state()).outstanding, '0.00')
        await db.exec(
          "INSERT INTO group_permissions SELECT 91,unnest(ARRAY['invoice.view','invoice.edit','invoice.post','invoice.receive'])"
        )
        const setup = (await api(f, 'invoice-options')).json()
        const invForm = {
          departmentId: 13,
          customerId: customer.json().id,
          templateId: setup.templates[0].id,
          billingName: '測試客戶',
          currency: 'TWD',
          start: '2026-12-01',
          end: '2026-12-31',
          instructions: '入帳至測試帳戶',
          lines: [{ description: '服務費', quantity: '1.5', unitPrice: '20000' }]
        }
        const draft = await api(f, 'billing-forms', 'POST', invForm, 'invoice-draft')
        assert.equal(draft.statusCode, 200, draft.body)
        const inv = 'billing-forms/' + draft.json().id
        const read = async () => (await api(f, inv)).json()
        assert.equal((await read()).total, '30000.00')
        assert.equal((await api(f, inv + '/preview')).json().total, '30000.00')
        assert.equal((await api(local, inv + '/preview')).statusCode, 404)
        assert.equal((await read()).outstanding, null)
        assert.equal((await api(local, inv)).statusCode, 404)
        assert.equal((await api(local, 'billing-forms')).json().total, 0)
        const edit = await api(
          f,
          inv + '/save',
          'POST',
          { ...invForm, version: 1, billingName: '更新後客戶抬頭' },
          'edit-invoice'
        )
        assert.equal(edit.statusCode, 200, edit.body)
        const arPost = { version: 2, date: '2026-12-31' }
        const ar = await api(f, inv + '/create-receivable', 'POST', arPost, 'AR')
        assert.equal(ar.statusCode, 200, ar.body)
        assert.deepEqual(
          (await api(f, inv + '/create-receivable', 'POST', arPost, 'AR')).json(),
          ar.json()
        )
        assert.equal(
          (await api(f, inv + '/create-receivable', 'POST', { ...arPost, version: 3 }, 'duplicate-AR'))
            .statusCode,
          409
        )
        assert.equal(
          (await api(f, inv + '/save', 'POST', { ...invForm, version: 3 }, 'locked')).statusCode,
          409
        )
        assert.equal((await readBank()).account.balance, '39999.99')
        for (const [date, amt, balance, left] of [
          ['2026-12-31', '12000.00', '51999.99', '18000.00'],
          ['2027-01-05', '18000.00', '69999.99', '0.00']
        ] as const) {
          const request = { date, accountId: bankId, amount: amt, version: (await read()).version }
          if (date === '2027-01-05') {
            const change = await api(f, 'book-cash-classes', 'POST',
              { companyId: 11, subject: 'revenue', classification: 'financing' }, 'test-financing')
            assert.equal(change.statusCode, 200, change.body)
          }
          assert.equal((await api(local, inv + '/receive', 'POST', request, 'outside')).statusCode, 404)
          assert.equal(
            (await api(f, inv + '/receive', 'POST', { ...request, amount: '30001.00' }, 'too-much'))
              .statusCode,
            422
          )
          const received = await api(f, inv + '/receive', 'POST', request, 'receive-' + date)
          assert.equal(received.statusCode, 200, received.body)
          assert.deepEqual(
            (await api(f, inv + '/receive', 'POST', request, 'receive-' + date)).json(),
            received.json()
          )
          assert.equal((await read()).outstanding, left)
          const account = await readBank()
          assert.equal(account.account.balance, balance)
          const receipt = account.payments.find(
            (p: { invoiceId: number; amount: string }) =>
              p.invoiceId === draft.json().id && p.amount === amt
          )
          const imported = await api(
            f,
            bankPath + '/import',
            'POST',
            {
              version: account.account.version,
              lines: [
                { date, reference: 'IN-' + date, amount: amt, direction: 'in' },
                { date, reference: 'OUT-' + date, amount: amt, direction: 'out' }
              ]
            },
            'deposit-' + date
          )
          assert.equal(imported.statusCode, 200, imported.body)
          const statement = await readBank()
          const lineId = (reference: string) =>
            statement.lines.find((l: { reference: string }) => l.reference === reference).id
          assert.equal((await match('match', lineId('OUT-' + date), receipt.id)).statusCode, 422)
          const matched = await match('match', lineId('IN-' + date), receipt.id)
          assert.equal(matched.statusCode, 200, matched.body)
          assert.equal((await readBank()).account.balance, balance)
        }
        await db.exec(
          "INSERT INTO group_permissions SELECT 91,unnest(ARRAY['books.view','books.close','reports.view','bank.transfer'])"
        )
        const report = async (from: string, to: string) => {
          const res = await api(f, 'finance-reports?companyId=11&from=' + from + '&to=' + to)
          assert.equal(res.statusCode, 200, res.body)
          return res.json()
        }
        const dec = await report('2026-12-01', '2026-12-31'),
          jan = await report('2027-01-01', '2027-01-31')
        assert.equal(dec.accounts[0].balance, '58000.00')
        assert.equal(jan.accounts[0].balance, '69999.99')
        const balance = (code: string) =>
          dec.balances.find((b: { code: string }) => b.code === code)?.balance
        assert.equal(balance('bank'), '58000.00')
        assert.equal(balance('opening_equity'), '50000.00')
        assert.equal(balance('revenue'), '30000.00')
        assert.equal(balance('expense'), '10000.01')
        const cents = (code: string) => BigInt(balance(code).replace('.', ''))
        assert.equal(cents('bank') + cents('receivable'), 7600000n)
        assert.equal(
          cents('payable') + cents('opening_equity') + cents('revenue') - cents('expense'),
          7600000n
        )
        assert.deepEqual(dec.cashflow, [
          { currency: 'TWD', classification: 'operating', income: '12000.00', expense: '4000.00' }
        ])
        assert.equal(balance('payable'), '6000.01')
        assert.equal(balance('receivable'), '18000.00')
        const dash = await api(f, 'finance-dashboard?bucket=bank')
        assert.equal(dash.statusCode, 200, dash.body)
        assert.equal(dash.json().items[0].amount, '69999.99')
        const cash = await api(
          f,
          'bank-accounts',
          'POST',
          { ...bankForm, kind: 'petty', name: '測試零用金', opening: '0' },
          'petty'
        )
        assert.equal(cash.statusCode, 200, cash.body)
        const move = {
          from: bankId,
          to: cash.json().id,
          date: '2027-01-06',
          departmentId: 12,
          amount: '500',
          fee: '10',
          reason: '零用金撥補',
          version: (await readBank()).account.version
        }
        const moved = await api(f, 'account-transfers', 'POST', move, 'transfer')
        assert.equal(moved.statusCode, 200, moved.body)
        assert.deepEqual(
          (await api(f, 'account-transfers', 'POST', move, 'transfer')).json(),
          moved.json()
        )
        assert.equal((await readBank()).account.balance, '69489.99')
        const janAfterTransfer = await report('2027-01-01', '2027-01-31')
        assert.deepEqual(janAfterTransfer.cashflow, [
          { currency: 'TWD', classification: 'financing', income: '18000.00', expense: '0' },
          { currency: 'TWD', classification: 'investing', income: '0', expense: '6000.01' },
          { currency: 'TWD', classification: 'operating', income: '0', expense: '10.00' }
        ])
        assert.equal(
          janAfterTransfer.accounts.find((a: { id: number }) => a.id === cash.json().id).balance,
          '500.00'
        )
        assert.equal(
          janAfterTransfer.flow.reduce(
            (s: number, r: { expense: string }) => s + Math.round(Number(r.expense) * 100),
            0
          ),
          601001
        )
        const jp = {
          companyId: 11,
          date: '2027-01-12',
          currency: 'TWD',
          reason: '驗收期初',
          opening: true,
          lines: [{ departmentId: 12, debit: 'expense', credit: 'opening_equity', amount: '20' }]
        }
        assert.equal((await api(f, 'book-journals/preview', 'POST', jp)).json().total, '20.00')
        const j = await api(f, 'book-journals/post', 'POST', jp, 'opening')
        assert.equal(j.statusCode, 200, j.body)
        const rev = { id: j.json().id, date: '2027-01-13', reason: '期初修正' }
        assert.equal((await api(f, 'book-journals/reverse', 'POST', rev, 'reverse')).statusCode, 200)
        assert.equal(
          (await api(f, 'book-journals/reverse', 'POST', rev, 'reverse-again')).statusCode,
          409
        )
        const closing = { companyId: 11, month: '2026-12' }
        assert.equal((await api(f, 'book-periods/preview', 'POST', closing)).json().closed, false)
        await db.exec('UPDATE finance_payables SET original=original+1')
        assert.equal((await api(f, 'book-periods/close', 'POST', closing, 'bad-close')).statusCode, 409)
        await db.exec('UPDATE finance_payables SET original=original-1')
        assert.equal((await api(f, 'book-periods/close', 'POST', closing, 'close')).json().closed, true)
        assert.equal(
          (await api(f, 'book-journals/post', 'POST', { ...jp, date: '2026-12-31' }, 'late')).statusCode,
          409
        )
        const earlier = await api(f, 'book-journals/post', 'POST', { ...jp, date: '2026-11-30' }, 'earlier')
        assert.equal(earlier.statusCode, 409)
        const limited = await api(local, 'finance-reports?companyId=11&from=2026-12-01&to=2026-12-31')
        assert.equal(limited.statusCode, 200, limited.body)
        assert.equal(limited.json().whole, false)
        assert.deepEqual(limited.json().accounts, [])
        assert.equal(
          (
            await api(
              local,
              'finance-reports?companyId=11&departmentId=13&from=2026-12-01&to=2026-12-31'
            )
          ).statusCode,
          403
        )
        await db.exec("INSERT INTO group_permissions VALUES(91,'assets.manage'),(91,'assets.view')")
        const domain = {
          kind: 'domain',
          departmentId: 13,
          name: 'qa.example.test',
          provider: '驗收註冊商',
          owner: 'F',
          due: '2027-01-31',
          remindDays: 30,
          active: true,
          currency: 'TWD',
          cost: '900.00',
          autoRenew: false,
          cycle: '年',
          identifier: '',
          url: '',
          vault: '',
          customerId: null,
          projectId: null
        }
        const asset = await api(f, 'service-assets', 'POST', domain, 'asset')
        assert.equal(asset.statusCode, 200, asset.body)
        const assetId = asset.json().id
        assert.equal((await api(local, 'service-assets?kind=domain')).json().total, 0)
        assert.equal((await api(local, 'service-assets/' + assetId + '/history')).statusCode, 403)
        assert.equal(await scheduleRenewals(db, '2026-12-31'), 0)
        assert.equal(await scheduleRenewals(db, '2027-01-01'), 1)
        assert.equal(await scheduleRenewals(db, '2027-01-01'), 0)
        const renewal = { ...domain, id: assetId, version: 1, renew: true, due: '2028-01-31' }
        const renewed = await api(f, 'service-assets', 'POST', renewal, 'renew')
        assert.equal(renewed.statusCode, 200, renewed.body)
        assert.equal((await api(f, 'service-assets', 'POST', renewal, 'renew')).json().version, 2)
        assert.equal((await api(f, 'service-assets', 'POST', renewal, 'old-renew')).statusCode, 409)
        assert.equal((await api(f, 'service-assets/' + assetId + '/history')).json().items.length, 2)
        assert.equal(await scheduleRenewals(db, '2028-01-01'), 1)
        const subscription = {
          ...domain, kind: 'subscription', name: '測試服務', identifier: 'qa-account',
          url: 'https://example.test/login', vault: '測試保管位置', due: '2029-01-31'
        }
        const createdSub = await api(f, 'service-assets', 'POST', subscription, 'sub-create')
        assert.equal(createdSub.statusCode, 200, createdSub.body)
        const handover = { ...subscription, departmentId: 12, owner: 'A', id: createdSub.json().id, version: 1 }
        assert.equal((await api(local, 'service-assets', 'POST', handover, 'sub-denied')).statusCode, 403)
        const handed = await api(f, 'service-assets', 'POST', handover, 'sub-handover')
        assert.equal(handed.statusCode, 200, handed.body)
        assert.equal((await api(local, 'service-assets?kind=subscription&active=true')).json().total, 1)
        const subHistory = 'service-assets/' + createdSub.json().id + '/history'
        assert.equal((await api(local, subHistory)).json().items.length, 1)
        assert.equal((await api(f, subHistory)).json().items.length, 2)
        const disabled = await api(local, 'service-assets', 'POST', { ...handover, version: 2, active: false }, 'sub-disable')
        assert.equal(disabled.statusCode, 200, disabled.body)
        assert.equal((await api(local, 'service-assets?kind=subscription&active=false')).json().total, 1)
        await db.exec(
          "INSERT INTO group_permissions SELECT 91,unnest(ARRAY['content.view','content.manage','calendar.view','calendar.manage','notices.view','notices.manage','feedback.view','feedback.manage','activity.view','activity.export'])"
        )
        const notice = await api(
          f,
          'office-notices',
          'POST',
          { companyId: 11, departmentId: 13, version: 0, event: 'content', active: true },
          'rule'
        )
        assert.equal(notice.statusCode, 200, notice.body)
        const doc = {
          companyId: 11,
          departmentId: 13,
          teamId: null,
          kind: 'handbook',
          title: '測試守則',
          body: '簽收驗收',
          start: '2026-01-01T00:00:00+08:00',
          end: null,
          ack: true,
          attachment: { name: 'test.pdf', data: Buffer.from('%PDF-1.4 fixture').toString('base64') }
        }
        const savedDoc = await api(f, 'office-documents', 'POST', doc, 'handbook')
        assert.equal(savedDoc.statusCode, 200, savedDoc.body)
        const docId = savedDoc.json().id
        assert.equal((await api(local, 'office-documents/' + docId + '/attachment')).statusCode, 403)
        assert.equal((await api(f, 'office-documents/' + docId + '/attachment')).json().name, 'test.pdf')
        const published = await api(
          f,
          'office-documents/' + docId + '/state',
          'POST',
          { version: 1, state: 'published' },
          'publish'
        )
        assert.equal(published.statusCode, 200, published.body)
        await deliverOfficeNotices(db)
        await deliverOfficeNotices(db)
        const sent = await api(f, 'office-notices')
        assert.deepEqual(
          sent.json().delivery.map((x: { sent: number; failed: number }) => [x.sent, x.failed]),
          [[2, 0]]
        )
        assert.equal((await api(local, 'office-documents?kind=handbook')).json().total, 0)
        const evt = await api(
          f,
          'office-calendar',
          'POST',
          {
            companyId: 11,
            departmentId: 13,
            teamId: null,
            title: '會議',
            body: '',
            start: '2026-12-01T09:00:00+08:00',
            end: '2026-12-01T10:00:00+08:00',
            cancelled: false
          },
          'meeting'
        )
        assert.equal(evt.statusCode, 200, evt.body)
        assert.equal((await api(f, 'office-calendar?month=2026-12')).json().total, 1)
        assert.equal((await api(local, 'office-calendar?month=2026-12')).json().total, 0)
        const [fb] = await db.query(
          "INSERT INTO employee_feedback(employee_id,body) VALUES('F','意見') RETURNING id"
        )
        const reply = await api(
          f,
          'office-feedback',
          'POST',
          { id: fb!.id, version: 1, status: 'closed', body: '已處理' },
          'feedback'
        )
        assert.equal(reply.statusCode, 200, reply.body)
        assert.equal((await api(f, 'office-feedback')).json().items[0].history.length, 1)
        assert.equal((await api(local, 'office-feedback')).json().total, 0)
        assert.equal((await api(f, 'office-activity?module=feedback&export=1')).json().total, 1)
        assert.equal((await api(local, 'office-activity?module=feedback&export=1')).json().total, 0)
        const journal = await db.query(
          'SELECT e.debit,e.credit,e.amount::text FROM finance_entries e JOIN finance_vouchers v ON v.id=e.voucher_id WHERE v.invoice_id=$1 ORDER BY v.id',
          [draft.json().id]
        )
        assert.deepEqual(journal, [
          { debit: 'receivable', credit: 'revenue', amount: '30000.00' },
          { debit: 'bank', credit: 'receivable', amount: '12000.00' },
          { debit: 'bank', credit: 'receivable', amount: '18000.00' }
        ])
      }
      assert.equal(approved.status, 'approved')
      assert.equal(approved.postingStatus, 'unposted')
      assert.equal(approved.settlementStatus, 'unpaid')
      assert.deepEqual(
        approved.content.lines[0].allocations.map((a: { amount: string }) => a.amount),
        ['7000.00', '3000.01']
      )
      if (formal) assert.equal(approved.history[0].actor, 'reviewer')
      assert.deepEqual(approved.history, (await api(f, path)).json().history)
      assert.deepEqual(
        approved.history
          .filter((h: { action: string }) => h.action === 'submit')
          .map((h: { snapshot: { evidenceIds: number[] } }) => h.snapshot.evidenceIds.length),
        [2, 1]
      )
      assert.equal(
        (await api(f, 'expense-claims?view=finance&status=approved')).json().items[0].amount,
        '10000.01'
      )
      assert.equal(
        (
          await api(f, 'projects/' + p.json().id, 'PATCH', {
            ...project,
            active: false,
            version: 1
          })
        ).statusCode,
        200
      )
      assert.equal((await api(a, 'crm-options')).json().projects.length, 0)
      assert.equal((await api(a, path)).json().content.lines[0].allocations[1].projectName, '春季活動')
      assert.equal((await api(f, path + '/evidence/' + proof.json().id)).statusCode, 200)
      await db.exec(
        formal
          ? "DELETE FROM group_permissions WHERE group_id=91 AND permission='attachments.read'"
          : "DELETE FROM employee_access_grants WHERE employee_id='F' AND permission='attachments.read'"
      )
      assert.equal((await api(f, path + '/evidence/' + proof.json().id)).statusCode, 404)
      await db.exec(
        formal
          ? 'UPDATE admin_group_assignments SET company_wide=false WHERE id=91; INSERT INTO admin_assignment_departments(assignment_id,company_id,department_id) VALUES(91,11,12)'
          : "UPDATE employee_access_grants SET department_id=12 WHERE employee_id='F' AND permission='expense.view'"
      )
      assert.equal((await api(f, 'expense-claims?view=finance')).json().total, 0)
      assert.equal((await api(f, path)).statusCode, 404)
      complete = true
    } finally {
      await app.close()
      try {
        if (temporary && complete) {
          const backup = join(temporary, 'restored')
          await cp(join(temporary, 'source'), backup, { recursive: true, errorOnExist: true })
          process.env.PGLITE_DIR = backup
          const restored = await openDatabase()
          try {
            await migrate(restored)
            assert.equal(
              (
                await restored.query(
                  "SELECT closed FROM finance_periods WHERE company_id=11 AND month='2026-12-01'"
                )
              )[0]?.closed,
              true
            )
            assert.equal(
              (await restored.query('SELECT original::text FROM finance_payables'))[0]?.original,
              '10000.01'
            )
            assert.equal(
              (
                await restored.query(
                  'SELECT count(*)::int AS n FROM expense_evidence WHERE octet_length(content)>0'
                )
              )[0]?.n,
              2
            )
          } finally {
            await restored.close()
          }
        }
      } finally {
        delete process.env.PGLITE_DIR
        delete process.env.AUTH_MODE
        if (temporary && dirname(resolve(temporary)) === resolve(tmpdir()))
          await rm(temporary, { recursive: true, force: true })
      }
    }
  })
