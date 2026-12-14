<script setup lang="ts">
  import { computed, ref, watch } from 'vue'
  import { useRouter } from 'vue-router'
  import { z } from 'zod'
  import { call } from '@/api/crm'
  const names = {
    review: '待審請款',
    post: '核准待過帳',
    pay: '應付未結',
    bank: '帳戶餘額'
  }
  type Bucket = keyof typeof names
  const named = z.object({ id: z.number(), name: z.string() })
  const schema = z.object({
    companies: named.array(),
    departments: named.extend({ company_id: z.number() }).array(),
    totals: z
      .object({
        bucket: z.enum(['review', 'post', 'pay', 'receive', 'bank']),
        currency: z.string(),
        amount: z.string(),
        count: z.number()
      })
      .array(),
    items: z
      .object({ id: z.number(), title: z.string(), currency: z.string(), amount: z.string() })
      .array()
  })
  const data = ref<z.infer<typeof schema>>(),
    company = ref<number>(),
    department = ref<number>(),
    bucket = ref<Bucket>('review'),
    currency = ref(''),
    page = ref(1),
    size = ref(25),
    busy = ref(false),
    error = ref('')
  const router = useRouter()
  const total = computed(
    () =>
      data.value?.totals
        .filter((r) => r.bucket === bucket.value && (!currency.value || r.currency === currency.value))
        .reduce((s, r) => s + r.count, 0) ?? 0
  )
  let generation = 0
  async function refresh() {
    const turn = ++generation
    busy.value = true
    error.value = ''
    const q = new URLSearchParams({
      bucket: bucket.value,
      page: String(page.value),
      pageSize: String(size.value)
    })
    if (company.value) q.set('companyId', String(company.value))
    if (department.value) q.set('departmentId', String(department.value))
    if (currency.value) q.set('currency', currency.value)
    try {
      const result = await call(schema, 'finance-dashboard?' + q)
      if (turn === generation) data.value = result
    } catch (e) {
      if (turn === generation) {
        data.value = undefined
        error.value = (e as Error).message
      }
    } finally {
      if (turn === generation) busy.value = false
    }
  }
  watch(company, () => {
    department.value = undefined
  })
  watch([department, company, bucket, currency, size], () => {
    page.value = 1
  })
  watch([department, company, bucket, currency, page, size], refresh, { immediate: true })
  function select(key: Bucket, money = '') {
    bucket.value = key
    currency.value = money
    page.value = 1
  }
  function open(id: number) {
    return router.push(
      bucket.value === 'bank'
          ? { path: '/finance/cash-management', query: { id } }
          : '/finance/expense-claims/' + id
    )
  }
</script>
<template>
  <section class="finance-page">
    <header class="bar"><h1>財務首頁</h1><el-button @click="refresh">重新整理</el-button></header>
    <el-alert v-if="error" :title="error" type="error" />
    <el-form inline
      ><el-form-item label="公司"
        ><el-select v-model="company" clearable placeholder="全部公司" style="width: 180px"
          ><el-option
            v-for="c in data?.companies"
            :key="c.id"
            :value="c.id"
            :label="c.name" /></el-select
      ></el-form-item>
      <el-form-item label="部門"
        ><el-select v-model="department" clearable placeholder="全部部門" style="width: 180px"
          ><el-option
            v-for="d in data?.departments.filter((d) => !company || company === d.company_id)"
            :key="d.id"
            :value="d.id"
            :label="d.name" /></el-select></el-form-item
    ></el-form>
    <div class="metrics"
      ><el-card v-for="(name, key) in names" :key="key" shadow="never"
        ><el-button link :type="bucket === key ? 'primary' : 'default'" @click="select(key)">{{
          name
        }}</el-button>
        <div v-for="r in data?.totals.filter((r) => r.bucket === key)" :key="r.currency"
          ><el-button link @click="select(key, r.currency)"
            >{{ r.currency }} {{ r.amount }} · {{ r.count }} 筆</el-button
          ></div
        >
        <small v-if="!data?.totals.some((r) => r.bucket === key)">0 筆</small></el-card
      ></div
    >
    <h2>{{ names[bucket] }}{{ currency ? ' · ' + currency : '' }}</h2>
    <ArtTable height="auto" :data="data?.items || []" :loading="busy" empty-text="目前沒有符合條件的資料"
      ><el-table-column prop="title" label="單據／帳戶" /><el-table-column
        prop="currency"
        label="幣別"
      /><el-table-column prop="amount" label="金額" align="right" /><el-table-column
        label="操作"
        width="95"
        ><template #default="{ row }"
          ><el-button link type="primary" @click="open(row.id)">查看明細</el-button></template
        ></el-table-column
      ></ArtTable
    >
    <el-pagination
      v-model:current-page="page"
      v-model:page-size="size"
      :page-sizes="[25, 50, 100]"
      :total="total"
      layout="total, sizes, prev, pager, next"
    />
  </section>
</template>
<style scoped src="./expenses.css"></style>
<style scoped>
  .metrics {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
    gap: 12px;
  }
  .metrics small {
    display: block;
    color: var(--el-text-color-secondary);
  }
  h2 {
    font-size: 1.05rem;
  }
</style>
