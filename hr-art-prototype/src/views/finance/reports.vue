<script setup lang="ts">
  import { ref, watch, computed } from 'vue'
  import { z } from 'zod'
  import { call, taipeiDate } from '@/api/crm'
  import HrPagedList from '@/views/hr/modules/hr-paged-list.vue'
  const named = z.object({ id: z.number(), name: z.string() })
  const schema = z.object({
    companies: named.array(),
    departments: named.array(),
    company: z.number(),
    whole: z.boolean(),
    cashflow: z
      .object({
        currency: z.string(),
        classification: z.string(),
        income: z.string(),
        expense: z.string()
      })
      .array(),
    flow: z
      .object({
        currency: z.string(),
        department: z.string(),
        project: z.string().nullable(),
        income: z.string(),
        expense: z.string()
      })
      .array(),
    balances: z
      .object({
        code: z.string(),
        name: z.string(),
        currency: z.string(),
        family: z.string(),
        balance: z.string(),
        movement: z.string()
      })
      .array(),
    accounts: z
      .object({ id: z.number(), name: z.string(), currency: z.string(), balance: z.string() })
      .array(),
    entries: z
      .object({
        id: z.number(),
        date: z.string(),
        currency: z.string(),
        debit: z.string(),
        credit: z.string(),
        department: z.string(),
        amount: z.string(),
        claim_id: z.number().nullable(),
        invoice_id: z.number().nullable()
      })
      .array(),
    total: z.number()
  })
  const today = taipeiDate(),
    from = ref(today.slice(0, 7) + '-01'),
    to = ref(today),
    company = ref<number>(),
    department = ref<number>(),
    page = ref(1),
    size = ref(25),
    tab = ref('flow'),
    error = ref(''),
    loading = ref(false)
  const data = ref<z.infer<typeof schema>>()
  let seq = 0
  async function refresh() {
    const turn = ++seq
    error.value = ''
    if (!from.value || !to.value) {
      data.value = undefined
      loading.value = false
      return
    }
    loading.value = true
    const q = new URLSearchParams({
      from: from.value,
      to: to.value,
      page: String(page.value),
      pageSize: String(size.value)
    })
    if (company.value) q.set('companyId', String(company.value))
    if (department.value) q.set('departmentId', String(department.value))
    try {
      const rows = await call(schema, 'finance-reports?' + q)
      if (turn === seq) {
        data.value = rows
        company.value = rows.company
      }
    } catch (e) {
      if (turn === seq) {
        error.value = (e as Error).message
        data.value = undefined
      }
    } finally {
      if (turn === seq) loading.value = false
    }
  }
  watch([from, to, company, department, size], () => {
    page.value = 1
  })
  watch([from, to, company, department, page, size], refresh, { immediate: true })
  const classes: Record<string, string> = {
    operating: '營業活動',
    investing: '投資活動',
    financing: '籌資活動',
    unassigned: '未設定分類'
  }
  const names = { asset: '資產', liability: '負債', equity: '權益', revenue: '收入', expense: '費用' }
  const zero = BigInt(0),
    hundred = BigInt(100)
  function minor(v: string) {
    const [a, b = ''] = v.replace('-', '').split('.')
    return (
      (v.startsWith('-') ? -BigInt(1) : BigInt(1)) * (BigInt(a!) * hundred + BigInt(b.padEnd(2, '0')))
    )
  }
  function money(n: bigint) {
    const m = n < zero ? -n : n
    return (n < zero ? '-' : '') + String(m / hundred) + '.' + String(m % hundred).padStart(2, '0')
  }
  const summary = computed(() => {
    const map = new Map<
      string,
      {
        income: bigint
        expense: bigint
        profit: bigint
        earned: bigint
        assets: bigint
        liabilities: bigint
        equity: bigint
      }
    >()
    function row(k: string) {
      if (!map.has(k))
        map.set(k, {
          income: zero,
          expense: zero,
          profit: zero,
          earned: zero,
          assets: zero,
          liabilities: zero,
          equity: zero
        })
      return map.get(k)!
    }
    for (const r of data.value?.flow || []) {
      row(r.currency).income += minor(r.income)
      row(r.currency).expense += minor(r.expense)
    }
    for (const r of data.value?.balances || []) {
      const n = row(r.currency)
      if (r.family === 'asset') n.assets += minor(r.balance)
      if (r.family === 'liability') n.liabilities += minor(r.balance)
      if (r.family === 'equity') n.equity += minor(r.balance)
      if (r.family === 'revenue' || r.family === 'expense') {
        const sign = r.family === 'revenue' ? BigInt(1) : -BigInt(1)
        n.profit += sign * minor(r.movement)
        n.earned += sign * minor(r.balance)
      }
    }
    return Array.from(map, ([currency, r]) => ({
      currency,
      income: money(r.income),
      expense: money(r.expense),
      net: money(r.income - r.expense),
      profit: money(r.profit),
      earned: money(r.earned),
      assets: money(r.assets),
      liabilities: money(r.liabilities),
      equity: money(r.equity + r.earned),
      liabilitiesAndEquity: money(r.liabilities + r.equity + r.earned)
    }))
  })
</script>
<template>
  <section class="finance-page"
    ><header class="bar"><h1>財報管理</h1><el-button @click="refresh">重新整理</el-button></header>
    <el-alert v-if="error" :title="error" type="error" /><el-form inline label-position="top">
      <el-form-item label="公司"
        ><el-select v-model="company" style="width: 170px" @change="department = undefined"
          ><el-option
            v-for="c in data?.companies"
            :key="c.id"
            :value="c.id"
            :label="c.name" /></el-select
      ></el-form-item>
      <el-form-item label="部門"
        ><el-select clearable v-model="department" placeholder="全部授權部門" style="width: 170px"
          ><el-option
            v-for="d in data?.departments"
            :key="d.id"
            :value="d.id"
            :label="d.name" /></el-select
      ></el-form-item>
      <el-form-item label="起日"
        ><el-date-picker v-model="from" value-format="YYYY-MM-DD" /></el-form-item
      ><el-form-item label="迄日"><el-date-picker v-model="to" value-format="YYYY-MM-DD" /></el-form-item
    ></el-form>
    <el-tabs v-model="tab" v-loading="loading"
      ><el-tab-pane label="收支與現金流量" name="flow">
        <ArtTable height="auto" :data="summary"
          ><el-table-column prop="currency" label="幣別" /><el-table-column
            prop="income"
            label="實收" /><el-table-column prop="expense" label="實付" /><el-table-column
            prop="net"
            label="現金淨流量"
        /></ArtTable>
        <h3>現金流量分類</h3
        ><ArtTable height="auto" :data="data?.cashflow || []"
          ><el-table-column prop="currency" label="幣別" /><el-table-column label="分類"
            ><template #default="{ row }">{{ classes[row.classification] }}</template></el-table-column
          ><el-table-column prop="income" label="流入" /><el-table-column prop="expense" label="流出"
        /></ArtTable>
        <h3>部門與專案收支</h3
        ><HrPagedList :rows="data?.flow || []"
          ><template #default="{ pageRows }"
            ><ArtTable height="auto" :data="pageRows"
              ><el-table-column prop="department" label="部門" /><el-table-column
                prop="project"
                label="專案" /><el-table-column prop="currency" label="幣別" /><el-table-column
                prop="income"
                label="實收" /><el-table-column
                prop="expense"
                label="實付" /></ArtTable></template></HrPagedList
      ></el-tab-pane>
      <el-tab-pane v-if="data?.whole" label="帳戶結餘" name="accounts"
        ><HrPagedList :rows="data.accounts"
          ><template #default="{ pageRows }"
            ><ArtTable height="auto" :data="pageRows"
              ><el-table-column prop="name" label="帳戶" /><el-table-column
                prop="currency"
                label="幣別" /><el-table-column
                prop="balance"
                label="截至迄日餘額" /></ArtTable></template></HrPagedList
      ></el-tab-pane>
      <el-tab-pane
        v-for="kind in data?.whole ? ['balance', 'profit'] : ['profit']"
        :key="kind"
        :label="kind === 'profit' ? '損益表' : '資產負債表'"
        :name="kind"
      >
        <ArtTable height="auto" :data="summary"
          ><el-table-column prop="currency" label="幣別" /><template v-if="kind === 'balance'"
            ><el-table-column prop="assets" label="資產合計" /><el-table-column
              prop="liabilities"
              label="負債合計" /><el-table-column prop="equity" label="權益合計" /><el-table-column
              prop="liabilitiesAndEquity"
              label="負債及權益合計" /></template
          ><el-table-column
            :prop="kind === 'profit' ? 'profit' : 'earned'"
            :label="kind === 'profit' ? '本期損益' : '截至迄日累計損益（權益）'"
        /></ArtTable>
        <HrPagedList
          :rows="
            data?.balances.filter(
              (r) => ['revenue', 'expense'].includes(r.family) === (kind === 'profit')
            ) || []
          "
          ><template #default="{ pageRows }"
            ><ArtTable height="auto" :data="pageRows"
              ><el-table-column label="分類"
                ><template #default="{ row }">{{
                  names[row.family as keyof typeof names]
                }}</template></el-table-column
              ><el-table-column prop="name" label="會計科目" /><el-table-column
                prop="currency"
                label="幣別" /><el-table-column
                :prop="kind === 'profit' ? 'movement' : 'balance'"
                label="金額" /></ArtTable></template></HrPagedList
      ></el-tab-pane>
      <el-tab-pane label="傳票明細" name="entries"
        ><ArtTable height="auto" :data="data?.entries || []"
          ><el-table-column prop="id" label="傳票" /><el-table-column
            prop="date"
            label="日期"
          /><el-table-column prop="department" label="部門" /><el-table-column
            prop="debit"
            label="借方"
          /><el-table-column prop="credit" label="貸方" /><el-table-column
            prop="currency"
            label="幣別"
          /><el-table-column prop="amount" label="金額" /><el-table-column label="來源"
            ><template #default="{ row }"
              ><router-link
                v-if="row.claim_id"
                :to="'/finance/expense-claims/' + row.claim_id"
                >查看單據</router-link
              ></template
            ></el-table-column
          ></ArtTable
        >
        <el-pagination
          v-model:current-page="page"
          v-model:page-size="size"
          :page-sizes="[25, 50, 100]"
          :total="data?.total || 0"
          layout="total, sizes, prev, pager, next" /></el-tab-pane></el-tabs
  ></section>
</template>
<style scoped src="./expenses.css"></style>
