<script setup lang="ts">
  import { computed, ref, watch, onMounted } from 'vue'
  import { z } from 'zod'
  import { call, taipeiDate } from '@/api/crm'
  import { settlementWriter } from '@/api/settlement'
  import HrPagedList from '@/views/hr/modules/hr-paged-list.vue'
  const named = z.object({ id: z.number(), name: z.string() })
  const opts = z.object({
    companies: named.array(),
    departments: named.extend({ company_id: z.number() }).array(),
    subjects: z
      .object({
        code: z.string(),
        name: z.string(),
        family: z.string(),
        company_id: z.number().nullable()
      })
      .array(),
    cashClasses: z.object({ company_id: z.number(), subject: z.string(), class: z.string() }).array(),
    mappings: z.object({ company_id: z.number(), category: z.string(), subject: z.string() }).array(),
    editable: z.number().array(),
    closable: z.number().array()
  })
  const period = z.object({
    closed: z.boolean(),
    differences: z
      .object({ currency: z.string(), cash: z.string(), receivable: z.string(), payable: z.string() })
      .array(),
    rows: z
      .object({ currency: z.string(), debit: z.string(), credit: z.string(), vouchers: z.number() })
      .array(),
    entries: z
      .object({
        id: z.number(),
        date: z.string(),
        kind: z.string(),
        currency: z.string(),
        amount: z.string(),
        debit: z.string(),
        credit: z.string(),
        department: z.string(),
        reason: z.string(),
        reversal_of: z.number().nullable()
      })
      .array()
  })
  const options = ref<z.infer<typeof opts>>(),
    data = ref<z.infer<typeof period>>(),
    month = ref(taipeiDate().slice(0, 7)),
    company = ref<number>(),
    tab = ref('journal'),
    modal = ref(''),
    busy = ref(false),
    error = ref(''),
    confirmed = ref(''),
    preview = ref(''),
    write = settlementWriter()
  const subjects = computed(
    () => options.value?.subjects.filter((s) => !s.company_id || s.company_id === company.value) || []
  )
  const journalSubjects = computed(() =>
    subjects.value.filter((s) => !['bank', 'clearing', 'payable', 'receivable'].includes(s.code))
  )
  const newLine = () => ({
    debit: '',
    credit: '',
    amount: '',
    departmentId: undefined as number | undefined
  })
  const newForm = () => ({
    code: '',
    name: '',
    family: 'expense',
    classification: 'operating',
    category: '',
    subject: '',
    date: taipeiDate(),
    reason: '',
    currency: 'TWD',
    lines: [newLine()],
    id: 0
  })
  const form = ref(newForm())
  const families: Record<string, string> = {
    asset: '資產',
    liability: '負債',
    equity: '權益',
    revenue: '收入',
    expense: '費用'
  }
  const classes: Record<string, string> = {
    operating: '營業活動',
    investing: '投資活動',
    financing: '籌資活動'
  }
  const kinds: Record<string, string> = {
    post: '請款過帳',
    payment: '付款',
    receipt: '收款',
    receivable: '對客請款',
    transfer_in: '轉入',
    transfer_out: '轉出',
    opening: '期初',
    journal: '手工傳票',
    reversal: '沖銷'
  }
  const editable = computed(() => !!company.value && options.value?.editable.includes(company.value))
  let generation = 0
  async function load() {
    const turn = ++generation
    data.value = undefined
    if (!company.value || !month.value) return
    try {
      const result = await call(period, 'book-periods/preview', 'POST', {
        companyId: company.value,
        month: month.value
      })
      if (turn === generation) data.value = result
    } catch (e) {
      if (turn === generation) error.value = (e as Error).message
    }
  }
  async function choices() {
    options.value = await call(opts, 'book-options')
    company.value ??= options.value.companies[0]?.id
  }
  onMounted(() =>
    choices().catch((e) => {
      error.value = e.message
    })
  )
  watch([company, month], load)
  function start(mode: string, id = 0) {
    error.value = ''
    preview.value = ''
    confirmed.value = ''
    form.value = { ...newForm(), id }
    modal.value = mode
  }
  async function submit() {
    if (busy.value) return
    busy.value = true
    error.value = ''
    try {
      const f = form.value
      const base = { companyId: company.value }
      const ok = z.object({ ok: z.boolean() })
      if (modal.value === '新增科目')
        await write(ok, 'book-subjects', { ...base, code: f.code, name: f.name, family: f.family })
      else if (modal.value === '現金流分類')
        await write(ok, 'book-cash-classes', {
          ...base,
          subject: f.subject,
          classification: f.classification
        })
      else if (modal.value === '類別對應')
        await write(ok, 'book-mappings', { ...base, category: f.category, subject: f.subject })
      else if (modal.value === '確認月結')
        await write(period, 'book-periods/close', { ...base, month: month.value })
      else if (modal.value === '沖銷')
        await write(z.object({ id: z.number() }), 'book-journals/reverse', {
          id: f.id,
          date: f.date,
          reason: f.reason
        })
      else {
        const payload = {
          ...base,
          date: f.date,
          currency: f.currency,
          reason: f.reason,
          lines: f.lines,
          opening: modal.value === '登錄期初'
        }
        if (confirmed.value !== JSON.stringify(payload)) {
          preview.value = (
            await call(z.object({ total: z.string() }), 'book-journals/preview', 'POST', payload)
          ).total
          confirmed.value = JSON.stringify(payload)
          return
        }
        await write(z.object({ id: z.number() }), 'book-journals/post', payload)
      }
      modal.value = ''
      await choices()
      await load()
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      busy.value = false
    }
  }
  watch(
    form,
    () => {
      confirmed.value = ''
      preview.value = ''
    },
    { deep: true }
  )
</script>
<template>
  <section class="finance-page"
    ><header class="bar"><h1>會計與月結</h1><el-button @click="load">重新整理</el-button></header>
    <el-alert v-if="error && !modal" :title="error" type="error" />
    <el-form inline label-position="top"
      ><el-form-item label="公司"
        ><el-select v-model="company" style="width: 180px"
          ><el-option
            v-for="c in options?.companies"
            :key="c.id"
            :value="c.id"
            :label="c.name" /></el-select></el-form-item
      ><el-form-item label="會計期間"
        ><el-date-picker v-model="month" type="month" value-format="YYYY-MM" /></el-form-item
    ></el-form>
    <el-tabs v-model="tab"
      ><el-tab-pane label="傳票與期初" name="journal"
        ><div v-if="editable" class="toolbar"
          ><el-button type="primary" @click="start('新增傳票')">新增傳票</el-button
          ><el-button @click="start('登錄期初')">登錄期初</el-button></div
        >
        <HrPagedList :rows="data?.entries || []"
          ><template #default="{ pageRows }"
            ><ArtTable height="auto" :data="pageRows"
              ><el-table-column prop="id" label="傳票" /><el-table-column
                prop="date"
                label="日期"
              /><el-table-column label="類別"
                ><template #default="{ row }">{{ kinds[row.kind] }}</template></el-table-column
              ><el-table-column prop="department" label="部門" /><el-table-column
                prop="debit"
                label="借方"
              /><el-table-column prop="credit" label="貸方" /><el-table-column
                prop="currency"
                label="幣別"
              /><el-table-column prop="amount" label="金額" /><el-table-column
                prop="reason"
                label="摘要"
              /><el-table-column label="操作"
                ><template #default="{ row }"
                  ><el-button
                    v-if="editable && ['journal', 'opening'].includes(row.kind)"
                    link
                    @click="start('沖銷', row.id)"
                    >沖銷</el-button
                  ></template
                ></el-table-column
              ></ArtTable
            ></template
          ></HrPagedList
        ></el-tab-pane
      >
      <el-tab-pane label="會計科目" name="subjects"
        ><el-button v-if="editable" @click="start('新增科目')">新增科目</el-button
        ><HrPagedList :rows="subjects"
          ><template #default="{ pageRows }"
            ><ArtTable height="auto" :data="pageRows"
              ><el-table-column prop="code" label="代碼" /><el-table-column
                prop="name"
                label="科目"
              /><el-table-column label="分類"
                ><template #default="{ row }">{{ families[row.family] }}</template></el-table-column
              ></ArtTable
            ></template
          ></HrPagedList
        ></el-tab-pane
      >
      <el-tab-pane label="費用類別對應" name="map"
        ><el-button v-if="editable" @click="start('類別對應')">設定對應</el-button
        ><HrPagedList :rows="options?.mappings.filter((m) => m.company_id === company) || []"
          ><template #default="{ pageRows }"
            ><ArtTable height="auto" :data="pageRows"
              ><el-table-column prop="category" label="費用類別" /><el-table-column
                prop="subject"
                label="科目代碼" /></ArtTable></template></HrPagedList
      ></el-tab-pane>
      <el-tab-pane label="現金流分類" name="cashclass"
        ><el-button v-if="editable" @click="start('現金流分類')">設定現金流分類</el-button
        ><HrPagedList :rows="options?.cashClasses.filter((c) => c.company_id === company) || []"
          ><template #default="{ pageRows }"
            ><ArtTable height="auto" :data="pageRows"
              ><el-table-column prop="subject" label="科目" /><el-table-column label="分類"
                ><template #default="{ row }">{{ classes[row.class] }}</template></el-table-column
              ></ArtTable
            ></template
          ></HrPagedList
        ></el-tab-pane
      >
      <el-tab-pane label="試結與月結" name="close"
        ><div class="toolbar"
          ><el-tag>{{ data?.closed ? '已結帳' : '開放中' }}</el-tag
          ><el-button @click="load">試結</el-button
          ><el-button
            v-if="company && options?.closable.includes(company) && !data?.closed"
            type="primary"
            @click="start('確認月結')"
            >關閉期間</el-button
          ></div
        >
        <el-alert
          v-if="data"
          :type="data.differences.length ? 'error' : 'success'"
          :title="data.differences.length ? '總帳與收付明細有差額' : '總帳與收付、應收、應付明細相符'"
          :closable="false" /><ArtTable
          v-if="data?.differences.length"
          height="auto"
          :data="data.differences"
          ><el-table-column prop="currency" label="幣別" /><el-table-column
            prop="cash"
            label="資金差額" /><el-table-column prop="receivable" label="應收差額" /><el-table-column
            prop="payable"
            label="應付差額" /></ArtTable
        ><ArtTable height="auto" :data="data?.rows || []"
          ><el-table-column prop="currency" label="幣別" /><el-table-column
            prop="vouchers"
            label="傳票數" /><el-table-column prop="debit" label="借方合計" /><el-table-column
            prop="credit"
            label="貸方合計" /></ArtTable></el-tab-pane
    ></el-tabs>
    <el-dialog :model-value="!!modal" :title="modal" width="min(780px,95vw)" @close="modal = ''"
      ><el-form label-position="top">
        <template v-if="modal === '新增科目'"
          ><el-form-item label="代碼"><el-input v-model="form.code" /></el-form-item
          ><el-form-item label="名稱"><el-input v-model="form.name" /></el-form-item
          ><el-form-item label="分類"
            ><el-select v-model="form.family"
              ><el-option
                v-for="(name, k) in families"
                :value="k"
                :label="name"
                :key="k" /></el-select></el-form-item
        ></template>
        <template v-else-if="modal === '現金流分類'"
          ><el-form-item label="科目"
            ><el-select v-model="form.subject"
              ><el-option
                v-for="s in subjects"
                :key="s.code"
                :value="s.code"
                :label="s.name" /></el-select></el-form-item
          ><el-form-item label="分類"
            ><el-select v-model="form.classification"
              ><el-option
                v-for="(name, k) in classes"
                :key="k"
                :value="k"
                :label="name" /></el-select></el-form-item
        ></template>
        <template v-else-if="modal === '類別對應'"
          ><el-form-item label="費用類別"><el-input v-model="form.category" /></el-form-item
          ><el-form-item label="會計科目"
            ><el-select v-model="form.subject"
              ><el-option
                v-for="s in subjects.filter((s) => s.family === 'expense')"
                :key="s.code"
                :value="s.code"
                :label="s.name" /></el-select></el-form-item
        ></template>
        <p v-else-if="modal === '確認月結'">確認關閉 {{ month }}？結帳後，該期間的過帳及收付將鎖定。</p>
        <template v-else
          ><el-form-item label="業務日期"
            ><el-date-picker v-model="form.date" value-format="YYYY-MM-DD" /></el-form-item
          ><el-form-item label="摘要或沖銷原因"><el-input v-model="form.reason" /></el-form-item>
          <template v-if="modal !== '沖銷'"
            ><el-form-item label="幣別"><el-input v-model="form.currency" maxlength="3" /></el-form-item
            ><div class="journal-line" v-for="(line, i) in form.lines" :key="i"
              ><el-form-item label="部門"
                ><el-select v-model="line.departmentId"
                  ><el-option
                    v-for="d in options?.departments.filter((d) => d.company_id === company)"
                    :key="d.id"
                    :value="d.id"
                    :label="d.name" /></el-select></el-form-item
              ><el-form-item
                v-for="k in ['debit', 'credit'] as const"
                :key="k"
                :label="k === 'debit' ? '借方' : '貸方'"
                ><el-select v-model="line[k]"
                  ><el-option
                    v-for="s in journalSubjects"
                    :key="s.code"
                    :value="s.code"
                    :label="s.name" /></el-select></el-form-item
              ><el-form-item label="金額"><el-input v-model="line.amount" /></el-form-item
              ><el-button v-if="form.lines.length > 1" link @click="form.lines.splice(i, 1)"
                >移除</el-button
              ></div
            ><el-button @click="form.lines.push(newLine())">加入分錄</el-button></template
          ></template
        ></el-form
      >
      <el-alert
        v-if="preview"
        type="success"
        :title="'借貸合計各 ' + form.currency + ' ' + preview"
      /><el-alert v-if="error" type="error" :title="error" />
      <template #footer
        ><el-button @click="modal = ''">取消</el-button
        ><el-button type="primary" :loading="busy" @click="submit">{{
          ['新增傳票', '登錄期初'].includes(modal) ? (preview ? '確認過帳' : '預覽') : '確認'
        }}</el-button></template
      ></el-dialog
    ></section
  >
</template>
<style scoped src="./expenses.css"></style>
<style scoped>
  .toolbar,
  .journal-line {
    display: flex;
    gap: 12px;
    align-items: center;
    flex-wrap: wrap;
    margin-bottom: 12px;
  }
  .journal-line .el-form-item {
    flex: 1 1 125px;
  }
</style>
