<script setup lang="ts">
  import { useRoute } from 'vue-router'
  const route = useRoute()
  import { onMounted, ref, watch } from 'vue'
  import { z } from 'zod'
  import { call, taipeiDate } from '@/api/crm'
  import { bankOptions, preview, settlementWriter, statement } from '@/api/settlement'
  import HrPagedList from '@/views/hr/modules/hr-paged-list.vue'
  const choices = ref<z.infer<typeof bankOptions>>(),
    current = ref<number>(),
    data = ref<z.infer<typeof statement>>()
  const createOpen = ref(false),
    error = ref(''),
    busy = ref(false),
    csv = ref(''),
    staged = ref<z.infer<typeof preview>['rows']>([]),
    version = ref(0)
  const write = settlementWriter(),
    selected = ref<Record<number, number>>({}),
    undo = ref<{ lineId: number; paymentId: number; reason: string }>()
  const direction = ref<'in' | 'out'>('out')
  const fresh = () => ({
    kind: 'bank',
    name: '',
    companyId: choices.value?.companies[0]?.id,
    currency: 'TWD',
    opened: taipeiDate(),
    opening: '0',
    departments: [] as number[]
  })
  const form = ref(fresh())
  let generation = 0
  async function refresh(id = current.value) {
    const turn = ++generation
    const opts = await call(bankOptions, 'bank-accounts')
    if (turn !== generation) return
    choices.value = opts
    const target = id ?? opts.items[0]?.id
    current.value = target
    const rows = target ? await call(statement, 'bank-accounts/' + target) : undefined
    if (turn === generation) {
      data.value = rows
      staged.value = []
      selected.value = {}
    }
  }
  async function work(run: () => Promise<void>) {
    if (busy.value) return
    busy.value = true
    error.value = ''
    try {
      await run()
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      busy.value = false
    }
  }
  onMounted(() => work(() => refresh(Number(route.query.id) || undefined)))
  function switchBank(id: number) {
    csv.value = ''
    data.value = undefined
    void work(() => refresh(id))
  }
  function openAccountForm() {
    form.value = fresh()
    createOpen.value = true
  }
  async function create() {
    await work(async () => {
      const b = await write(z.object({ id: z.number() }), 'bank-accounts', form.value)
      createOpen.value = false
      await refresh(b.id)
    })
  }
  const transferOpen = ref(false)
  const movement = ref({
    to: undefined as number | undefined,
    departmentId: undefined as number | undefined,
    date: taipeiDate(),
    amount: '',
    fee: '0',
    reason: ''
  })
  async function transferCash() {
    await work(async () => {
      const a = data.value!.account
      await write(z.object({ id: z.number() }), 'account-transfers', {
        ...movement.value,
        from: a.id,
        version: a.version
      })
      transferOpen.value = false
      await refresh()
    })
  }
  function parseLines() {
    return csv.value
      .trim()
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/)
      .filter(Boolean)
      .map((s, i) => {
        const cells = s.split(',').map((v) => v.trim())
        if (cells.length !== 3) throw Error('第 ' + (i + 1) + ' 行需要日期、銀行序號、交易金額')
        return { date: cells[0], reference: cells[1], amount: cells[2], direction: direction.value }
      })
  }
  async function checkImport() {
    await work(async () => {
      const b = data.value!.account
      staged.value = (
        await call(preview, 'bank-accounts/' + b.id + '/preview', 'POST', {
          version: b.version,
          lines: parseLines()
        })
      ).rows
      version.value = b.version
    })
  }
  watch([csv, direction], () => (staged.value = []))
  async function importRows() {
    await work(async () => {
      await write(preview, 'bank-accounts/' + current.value + '/import', {
        version: version.value,
        lines: parseLines()
      })
      csv.value = ''
      await refresh()
    })
  }
  async function match(lineId: number, paymentId: number, reason?: string) {
    await work(async () => {
      await write(
        z.object({ ok: z.boolean() }),
        'bank-accounts/' + current.value + (reason === undefined ? '/match' : '/unmatch'),
        { version: data.value!.account.version, lineId, paymentId, reason: reason || '' }
      )
      undo.value = undefined
      await refresh()
    })
  }
  function openTransfer() {
    movement.value = {to: undefined, departmentId: undefined, date: taipeiDate(), amount: '', fee: '0', reason: ''}
    transferOpen.value = true
  }
</script>
<template>
  <section class="finance-page">
    <header class="bar">
      <h1>戶頭管理</h1>
      <el-button
        v-if="data?.canTransfer"
        @click="openTransfer"
        >帳戶互轉</el-button
      >
      <el-button v-if="choices?.companies.length" type="primary" @click="openAccountForm"
        >新增帳戶</el-button
      >
    </header>
    <el-alert v-if="error" :title="error" type="error" :closable="false" />
    <el-card shadow="never"
      ><el-form label-position="top"
        ><div class="grid">
          <el-form-item label="銀行帳戶">
            <el-select v-model="current" :disabled="busy" aria-label="銀行帳戶" @change="switchBank"
              ><el-option
                v-for="b in choices?.items"
                :key="b.id"
                :value="b.id"
                :label="b.name + ' · ' + b.currency" /></el-select
          ></el-form-item>
          <el-statistic
            v-if="data"
            title="帳戶帳面餘額"
            :value="Number(data.account.balance)"
            :precision="2"
            :prefix="data.account.currency" /></div></el-form
    ></el-card>
    <el-empty v-if="choices && !choices.items.length" description="尚無可查看的帳戶" />
    <el-tabs v-if="data" type="border-card"
      ><el-tab-pane label="收付款紀錄">
        <HrPagedList :rows="data.payments" v-slot="{ pageRows }"
          ><ArtTable :data="pageRows" height="auto"
            ><el-table-column prop="id" label="收付款編號" /><el-table-column
              prop="claimId"
              label="請款管理"
            /><el-table-column prop="invoiceId" label="對客請款" /><el-table-column
              prop="transferId"
              label="互轉單號"
            /><el-table-column prop="date" label="收付日期" /><el-table-column
              prop="amount"
              label="交易金額"
            /><el-table-column label="對帳"
              ><template #default="{ row }">{{
                row.lineId ? '已配對' : '待對帳'
              }}</template></el-table-column
            ></ArtTable
          ></HrPagedList
        ></el-tab-pane
      >
      <el-tab-pane label="銀行對帳">
        <el-form v-if="data.canReconcile" label-position="top"
          ><el-form-item label="收支方向"
            ><el-radio-group v-model="direction"
              ><el-radio-button value="out">支出</el-radio-button
              ><el-radio-button value="in">收入</el-radio-button></el-radio-group
            ></el-form-item
          ><el-form-item label="匯入銀行明細（CSV，每行依序填日期、銀行序號、金額，免標題）"
            ><el-input v-model="csv" type="textarea" :rows="3" placeholder="2026-12-09,TX001,4000.00"
          /></el-form-item>
          <div class="actions">
            <el-upload
              accept=".csv,text/csv"
              :show-file-list="false"
              :auto-upload="false"
              :on-change="
                async (file) => {
                  if (file.raw) csv = await file.raw.text()
                }
              "
              ><el-button>選取 CSV</el-button></el-upload
            ><el-button :disabled="busy || !csv.trim()" @click="checkImport">預覽匯入</el-button
            ><el-button type="primary" :disabled="busy || !staged.length" @click="importRows"
              >確認匯入</el-button
            >
          </div></el-form
        >
        <ArtTable v-if="staged.length" height="auto" :data="staged"
          ><el-table-column prop="date" label="銀行日期" /><el-table-column
            prop="reference"
            label="銀行序號"
          /><el-table-column prop="amount" label="交易金額" /><el-table-column label="匯入結果"
            ><template #default="{ row }">{{
              row.duplicate ? '已有相同明細' : '可匯入'
            }}</template></el-table-column
          ></ArtTable
        >
        <HrPagedList :rows="data.lines" v-slot="{ pageRows }"
          ><ArtTable :data="pageRows" height="auto"
            ><el-table-column prop="date" label="銀行日期" /><el-table-column
              prop="reference"
              label="銀行序號"
            /><el-table-column prop="amount" label="金額" />
            <el-table-column label="方向"
              ><template #default="{ row }">{{
                row.direction === 'in' ? '收入' : '支出'
              }}</template></el-table-column
            ><el-table-column label="帳面收付款" min-width="190"
              ><template #default="{ row }"
                ><span v-if="row.paymentId">已配對 #{{ row.paymentId }}</span>
                <el-select
                  v-else-if="data!.canReconcile"
                  v-model="selected[row.id]"
                  aria-label="選擇收付款"
                  ><el-option
                    v-for="p in data!.payments.filter(
                      (p) => !p.lineId && p.incoming === (row.direction === 'in')
                    )"
                    :key="p.id"
                    :value="p.id"
                    :label="'#' + p.id + ' · ' + p.date + ' · ' + p.amount" /></el-select
                ><span v-else>待對帳</span></template
              ></el-table-column
            >
            <el-table-column label="差額"
              ><template #default="{ row }">{{
                row.paymentId
                  ? '0.00'
                  : selected[row.id]
                    ? (
                        Number(row.amount) -
                        Number(data!.payments.find((p) => p.id === selected[row.id])?.amount)
                      ).toFixed(2)
                    : '—'
              }}</template></el-table-column
            >
            <el-table-column v-if="data.canReconcile" label="操作"
              ><template #default="{ row }"
                ><el-button
                  v-if="row.paymentId"
                  link
                  @click="undo = { lineId: row.id, paymentId: row.paymentId, reason: '' }"
                  >解除配對</el-button
                ><el-button
                  v-else
                  link
                  type="primary"
                  :disabled="busy || !selected[row.id]"
                  @click="match(row.id, selected[row.id]!)"
                  >配對</el-button
                ></template
              ></el-table-column
            ></ArtTable
          ></HrPagedList
        > </el-tab-pane
      ><el-tab-pane label="對帳歷程"
        ><HrPagedList :rows="data.history" v-slot="{ pageRows }"
          ><ArtTable :data="pageRows" height="auto"
            ><el-table-column prop="reference" label="銀行序號" /><el-table-column
              prop="paymentId"
              label="收付款編號" /><el-table-column prop="actor" label="配對人" /><el-table-column
              prop="matched"
              label="配對時間" /><el-table-column prop="undone" label="解除時間" /><el-table-column
              prop="reason"
              label="解除原因" /></ArtTable></HrPagedList></el-tab-pane
    ></el-tabs>
    <el-dialog
      :model-value="!!undo"
      title="解除銀行配對"
      width="min(440px,95vw)"
      @close="undo = undefined"
      ><el-input v-if="undo" v-model="undo.reason" type="textarea" placeholder="解除原因" /><template
        #footer
        ><el-button
          :disabled="busy || !undo?.reason.trim()"
          @click="match(undo!.lineId, undo!.paymentId, undo!.reason)"
          >確認解除</el-button
        ></template
      ></el-dialog
    >
    <el-dialog v-model="transferOpen" title="帳戶互轉" width="min(620px,95vw)"
      ><el-form class="grid" label-position="top"
        ><el-form-item label="轉入帳戶"
          ><el-select v-model="movement.to"
            ><el-option
              v-for="b in choices?.items.filter(
                (b) =>
                  b.id !== current &&
                  b.currency === data?.account.currency &&
                  b.company_id === data?.account.company_id
              )"
              :key="b.id"
              :value="b.id"
              :label="b.name" /></el-select
        ></el-form-item>
        <el-form-item label="歸屬部門"
          ><el-select v-model="movement.departmentId"
            ><el-option
              v-for="d in data?.transferDepartments"
              :key="d.id"
              :value="d.id"
              :label="d.name" /></el-select
        ></el-form-item>
        <el-form-item label="交易日期"
          ><el-date-picker v-model="movement.date" value-format="YYYY-MM-DD"
        /></el-form-item>
        <el-form-item label="轉帳金額"><el-input v-model="movement.amount" /></el-form-item
        ><el-form-item label="手續費"><el-input v-model="movement.fee" /></el-form-item
        ><el-form-item label="摘要"><el-input v-model="movement.reason" /></el-form-item></el-form
      ><el-alert v-if="error" :title="error" type="error" /><template #footer
        ><el-button @click="transferOpen = false">取消</el-button
        ><el-button type="primary" :loading="busy" @click="transferCash">確認互轉</el-button></template
      ></el-dialog
    >
    <el-dialog v-model="createOpen" title="新增銀行帳戶" width="min(640px,95vw)"
      ><el-form label-position="top" class="grid"
        ><el-form-item label="公司"
          ><el-select v-model="form.companyId" @change="form.departments = []"
            ><el-option
              v-for="c in choices?.companies"
              :key="c.id"
              :value="c.id"
              :label="c.name" /></el-select
        ></el-form-item>
        <el-form-item label="帳戶類型"
          ><el-select v-model="form.kind"
            ><el-option value="bank" label="銀行" /><el-option
              value="petty"
              label="零用金" /></el-select></el-form-item
        ><el-form-item label="帳戶名稱"><el-input v-model="form.name" /></el-form-item
        ><el-form-item label="幣別"><el-input v-model="form.currency" maxlength="3" /></el-form-item>
        <el-form-item label="期初日"
          ><el-date-picker v-model="form.opened" value-format="YYYY-MM-DD" /></el-form-item
        ><el-form-item label="期初餘額"
          ><el-input v-model="form.opening" inputmode="decimal"
        /></el-form-item>
        <el-form-item label="可使用部門"
          ><el-select multiple v-model="form.departments" placeholder="全公司"
            ><el-option
              v-for="d in choices?.departments.filter((d) => d.company_id === form.companyId)"
              :key="d.id"
              :label="d.name"
              :value="d.id" /></el-select></el-form-item></el-form
      ><el-alert v-if="error" :title="error" type="error" /><template #footer
        ><el-button @click="createOpen = false">取消</el-button
        ><el-button :loading="busy" type="primary" @click="create">儲存帳戶</el-button></template
      ></el-dialog
    >
  </section>
</template>
<style scoped src="./expenses.css"></style>
