<script setup lang="ts">
  import { useRoute } from 'vue-router'
  const route=useRoute()
  import { computed, onMounted, ref } from 'vue'
  import { ElMessage } from 'element-plus'
  import type { z } from 'zod'
  import { call, taipeiDate } from '@/api/crm'
  import { bankOptions, settlementWriter } from '@/api/settlement'
  import {
    invoicePreview,
    invoiceOptions,
    invoiceDetail,
    invoiceList,
    invoiceStatus,
    savedInvoice
  } from '@/api/invoices'
  import { invoicePages } from './invoice-preview'
  type Detail = z.infer<typeof invoiceDetail>
  const options = ref<z.infer<typeof invoiceOptions>>(),
    list = ref<z.infer<typeof invoiceList>>({ items: [], total: 0 })
  const current = ref<Detail>(),
    banks = ref<z.infer<typeof bankOptions>['items']>([])
  const page = ref(1),
    size = ref(25),
    show = ref(false),
    editing = ref(false),
    busy = ref(false),
    error = ref(''),
    images = ref<string[]>([])
  const write = settlementWriter()
  const newLine = () => ({ description: '', quantity: '1', unitPrice: '' })
  const empty = () => ({
    accountId: null as number | null,
    departmentId: undefined as number | undefined,
    customerId: undefined as number | undefined,
    templateId: options.value?.templates[0]?.id,
    billingName: '',
    currency: 'TWD',
    start: taipeiDate(),
    end: taipeiDate(),
    instructions: '',
    lines: [newLine()]
  })
  const form = ref(empty()),
    date = ref(taipeiDate()),
    amount = ref(''),
    bankId = ref<number>()
  const depts = computed(() => options.value?.departments.filter((d) => d.editable) || [])
  const dept = computed(() => depts.value.find((d) => d.id === form.value.departmentId))
  const customers = computed(
    () => options.value?.customers.filter((c) => c.company_id === dept.value?.company_id) || []
  )
  const accountOptions = computed(
    () =>
      options.value?.accounts.filter(
        (b) =>
          b.currency === form.value.currency &&
          b.company_id === dept.value?.company_id &&
          (!b.departments.length || b.departments.includes(dept.value!.id))
      ) || []
  )
  function changeDept() {
    form.value.accountId = null
    form.value.customerId = undefined
    form.value.billingName = ''
  }
  function chooseCustomer(id: number) {
    const c = customers.value.find((x) => x.id === id)
    form.value.billingName = c?.billing_name || c?.name || ''
  }
  function cents(s: string) {
    const [int, frac = ''] = s.split('.')
    return BigInt(int!) * BigInt(100) + BigInt(frac.padEnd(2, '0'))
  }
  const total = computed(() => {
    let sum = BigInt(0)
    for (const l of form.value.lines) {
      if (![l.quantity, l.unitPrice].every((s) => /^\d{1,14}(\.\d{1,2})?$/.test(s))) return '—'
      sum += (cents(l.quantity) * cents(l.unitPrice) + BigInt(50)) / BigInt(100)
    }
    return String(sum / BigInt(100)) + '.' + String(sum % BigInt(100)).padStart(2, '0')
  })
  const handle = async (fn: () => Promise<void>) => {
    if (busy.value) return
    busy.value = true
    error.value = ''
    try {
      await fn()
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      busy.value = false
    }
  }
  async function refresh() {
    list.value = await call(
      invoiceList,
      'billing-forms?page=' + page.value + '&pageSize=' + size.value
    )
  }
  onMounted(() =>
    handle(async () => {
      options.value = await call(invoiceOptions, 'invoice-options')
      await refresh()
      if(Number(route.query.id)) await detail(Number(route.query.id))
    })
  )
  function paginate(p: number) {
    page.value = p
    void handle(refresh)
  }
  function resize(s: number) {
    size.value = s
    paginate(1)
  }
  function create() {
    current.value = undefined
    form.value = empty()
    form.value.departmentId = depts.value[0]?.id
    error.value = ''
    editing.value = true
    show.value = true
  }
  async function detail(id: number) {
    const r = await call(invoiceDetail, 'billing-forms/' + id)
    current.value = r
    editing.value = false
    show.value = true
    date.value = taipeiDate()
    amount.value = r.outstanding || ''
    bankId.value = undefined
    banks.value = []
    if (r.posted && r.canReceive && r.outstanding !== '0.00') {
      const opts = await call(bankOptions, 'bank-accounts')
      banks.value = opts.items.filter(
        (b) =>
          b.company_id === r.company_id &&
          b.currency === r.content.currency &&
          (!b.departments.length || b.departments.includes(r.department_id))
      )
      bankId.value = banks.value.find((b) => b.id === r.content.accountId)?.id
    }
  }
  async function previewSaved(){
    await handle(async()=>{
      const snapshot=await call(invoicePreview,'billing-forms/'+current.value!.id+'/preview')
      if(snapshot.version!==current.value!.version)throw Error('請款單已更新，請重新開啟')
      images.value=invoicePages(snapshot)
    })
  }
  function edit() {
    form.value = JSON.parse(JSON.stringify(current.value!.content))
    editing.value = true
  }
  async function save() {
    await handle(async () => {
      const f = form.value
      if (
        !f.billingName.trim() ||
        !f.departmentId ||
        !f.customerId ||
        !f.templateId ||
        !f.instructions.trim() ||
        !f.start ||
        !f.end ||
        f.end < f.start ||
        !f.lines.length ||
        f.lines.some((l) => !l.description.trim() || !Number(l.quantity) || !Number(l.unitPrice)) ||
        total.value === '—'
      )
        throw Error('請確認期間、品項、金額與收款資料皆已填妥')
      const result = await write(
        savedInvoice,
        current.value ? 'billing-forms/' + current.value.id + '/save' : 'billing-forms',
        { ...f, version: current.value?.version }
      )
      await detail(result.id)
      await refresh()
      ElMessage.success('草稿已儲存')
    })
  }
  async function book(receive: boolean) {
    await handle(async () => {
      const r = current.value!
      await write(savedInvoice, 'billing-forms/' + r.id + (receive ? '/receive' : '/create-receivable'), {
        version: r.version,
        date: date.value,
        ...(receive ? { accountId: bankId.value, amount: amount.value } : {})
      })
      await detail(r.id)
      await refresh()
      ElMessage.success(receive ? '收款已登記' : '應收已建立')
    })
  }
</script>
<template>
  <section class="finance-page">
    <header class="bar">
      <h1>對客請款單</h1>
      <el-button v-if="depts.length" type="primary" @click="create">新增請款單</el-button>
    </header>
    <el-alert v-if="error && !show" type="error" :title="error" :closable="false" />
    <ArtTable height="auto" :loading="busy" :data="list.items" empty-text="目前沒有對客請款單">
      <el-table-column prop="id" label="單號" width="80" /><el-table-column
        prop="customer"
        label="客戶抬頭"
        min-width="160"
      />
      <el-table-column prop="department" label="開單部門" /><el-table-column
        prop="currency"
        label="幣別"
        width="80"
      />
      <el-table-column prop="total" label="請款金額" align="right" /><el-table-column
        prop="outstanding"
        label="應收餘額"
        align="right"
        ><template #default="{ row }">{{ row.outstanding ?? '—' }}</template></el-table-column
      >
      <el-table-column label="狀態"
        ><template #default="{ row }"
          ><el-tag>{{ invoiceStatus(row) }}</el-tag></template
        ></el-table-column
      >
      <el-table-column label="操作" fixed="right" width="80"
        ><template #default="{ row }"
          ><el-button link type="primary" @click="handle(() => detail(row.id))"
            >查看</el-button
          ></template
        ></el-table-column
      > </ArtTable
    ><el-pagination
      :total="list.total"
      :current-page="page"
      :page-size="size"
      :page-sizes="[25, 50, 100]"
      layout="total, sizes, prev, pager, next"
      @current-change="paginate"
      @size-change="resize"
    />
    <el-drawer
      v-model="show"
      :size="'min(820px,100vw)'"
      :title="current ? '對客請款單 #' + current.id : '新增對客請款單'"
      :close-on-click-modal="false"
    >
      <el-alert v-if="error" type="error" :title="error" :closable="false" />
      <el-form v-if="editing" label-position="top" :disabled="busy">
        <div class="grid">
          <el-form-item label="開單部門"
            ><el-select v-model="form.departmentId" :disabled="!!current" @change="changeDept"
              ><el-option
                v-for="d in depts"
                :key="d.id"
                :value="d.id"
                :label="d.company + ' ／ ' + d.name" /></el-select
          ></el-form-item>
          <el-form-item label="請款模板"
            ><el-select v-model="form.templateId"
              ><el-option
                v-for="t in options?.templates"
                :key="t.id"
                :value="t.id"
                :label="t.name + ' · v' + t.version" /></el-select
          ></el-form-item>
        </div>
        <div class="grid">
          <el-form-item label="客戶"
            ><el-select v-model="form.customerId" filterable @change="chooseCustomer"
              ><el-option
                v-for="c in customers"
                :key="c.id"
                :value="c.id"
                :label="c.name" /></el-select
          ></el-form-item>
          <el-form-item label="客戶抬頭"
            ><el-input v-model="form.billingName" maxlength="180"
          /></el-form-item>
        </div>
        <div class="grid">
          <el-form-item label="期間起日"
            ><el-date-picker v-model="form.start" value-format="YYYY-MM-DD" /></el-form-item
          ><el-form-item label="期間迄日"
            ><el-date-picker v-model="form.end" value-format="YYYY-MM-DD" /></el-form-item
          ><el-form-item label="幣別"
            ><el-input v-model="form.currency" maxlength="3" @input="form.accountId = null"
          /></el-form-item>
        </div>
        <el-divider content-position="left">請款品項</el-divider>
        <div v-for="(l, i) in form.lines" :key="i" class="grid">
          <el-form-item label="品項"
            ><el-input v-model="l.description" maxlength="180" /></el-form-item
          ><el-form-item label="數量"
            ><el-input v-model="l.quantity" inputmode="decimal" /></el-form-item
          ><el-form-item label="單價"
            ><el-input v-model="l.unitPrice" inputmode="decimal" /></el-form-item
          ><el-button
            link
            type="danger"
            :disabled="form.lines.length === 1"
            @click="form.lines.splice(i, 1)"
            >移除</el-button
          >
        </div>
        <el-button :disabled="form.lines.length >= 50" @click="form.lines.push(newLine())"
          >新增品項</el-button
        >
        <p class="actions">請款總額　{{ form.currency }} {{ total }}</p>
        <el-form-item label="預定收款帳戶"
          ><el-select
            v-model="form.accountId"
            clearable
            :value-on-clear="null"
            placeholder="選擇同幣別帳戶"
            ><el-option
              v-for="b in accountOptions"
              :key="b.id"
              :value="b.id"
              :label="b.name" /></el-select></el-form-item
        ><el-form-item label="收款資料"
          ><el-input
            type="textarea"
            v-model="form.instructions"
            maxlength="500"
            placeholder="銀行、戶名及收款帳號"
        /></el-form-item>
      </el-form>
      <template v-else-if="current">
        <el-descriptions border :column="2"
          ><el-descriptions-item label="客戶抬頭">{{
            current.content.billingName
          }}</el-descriptions-item
          ><el-descriptions-item label="狀態">{{ invoiceStatus(current) }}</el-descriptions-item>
          <el-descriptions-item label="請款期間"
            >{{ current.content.start }} ～ {{ current.content.end }}</el-descriptions-item
          ><el-descriptions-item label="模板"
            >{{ current.content.template.name }} · v{{
              current.content.template.version
            }}</el-descriptions-item
          >
          <el-descriptions-item label="請款總額"
            >{{ current.content.currency }} {{ current.total }}</el-descriptions-item
          ><el-descriptions-item label="應收餘額">{{
            current.outstanding ?? '—'
          }}</el-descriptions-item>
          <el-descriptions-item label="預定收款帳戶">{{
            current.content.accountName || '—'
          }}</el-descriptions-item
          ><el-descriptions-item label="收款資料">{{
            current.content.instructions
          }}</el-descriptions-item></el-descriptions
        >
        <ArtTable height="auto" :data="current.content.lines"
          ><el-table-column prop="description" label="品項" /><el-table-column
            prop="unitPrice"
            label="單價" /><el-table-column prop="quantity" label="數量" /><el-table-column
            prop="amount"
            label="金額"
            align="right"
        /></ArtTable>
        <div class="actions">
          <el-button @click="previewSaved">預覽請款單</el-button
          ><el-button v-if="!current.posted && current.canEdit" @click="edit">編輯草稿</el-button>
        </div>
        <el-card
          v-if="
            (!current.posted && current.canPost) ||
            (current.posted && current.canReceive && current.outstanding !== '0.00')
          "
          shadow="never"
        >
          <el-form label-position="top" class="grid"
            ><el-form-item :label="current.posted ? '實際收款日' : '應收入帳日'"
              ><el-date-picker v-model="date" value-format="YYYY-MM-DD" :clearable="false"
            /></el-form-item>
            <template v-if="current.posted"
              ><el-form-item label="入帳帳戶"
                ><el-select v-model="bankId" placeholder="選擇同幣別帳戶"
                  ><el-option
                    v-for="b in banks"
                    :key="b.id"
                    :value="b.id"
                    :label="b.name" /></el-select
              ></el-form-item>
              <el-form-item label="本次收款金額"
                ><el-input v-model="amount" inputmode="decimal" /></el-form-item></template
          ></el-form>
          <div class="actions">
            <el-button
              type="primary"
              :loading="busy"
              :disabled="!date || (!!current.posted && (!bankId || !amount))"
              @click="book(!!current.posted)"
              >{{ current.posted ? '登記收款' : '建立應收' }}</el-button
            >
          </div></el-card
        >
        <ArtTable v-if="current.receipts.length" height="auto" :data="current.receipts"
          ><el-table-column prop="date" label="實際收款日" /><el-table-column
            prop="account"
            label="入帳帳戶" /><el-table-column
            prop="amount"
            label="收款金額"
            align="right" /></ArtTable
      ></template>
      <template #footer
        ><el-button @click="show = false">關閉</el-button
        ><el-button v-if="editing" type="primary" :loading="busy" @click="save"
          >儲存草稿</el-button
        ></template
      ></el-drawer
    >
    <el-dialog
      :model-value="images.length > 0"
      title="請款單預覽"
      width="min(800px,98vw)"
      @close="images = []"
    >
      <div v-for="(img, i) in images" :key="i">
        <img :src="img" :alt="'請款單第 ' + (i + 1) + ' 頁'" style="width: 100%" /><a
          :href="img"
          :download="'請款單-' + current?.id + '-' + (i + 1) + '.png'"
          >下載第 {{ i + 1 }} 頁 PNG</a
        >
      </div></el-dialog
    >
  </section>
</template>
<style scoped src="./expenses.css"></style>
