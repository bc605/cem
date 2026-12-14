<script setup lang="ts">
  import { computed, onMounted, ref } from 'vue'
  import { useRoute, useRouter } from 'vue-router'
  import ClaimSettlement from './claim-settlement.vue'
  import { ElMessage } from 'element-plus'
  import { z } from 'zod'
  import {
    call,
    optionsSchema,
    detail,
    result,
    evidenceUrl,
    taipeiDate,
    actionNames,
    claimStatus,
    statusNames,
    type ClaimForm
  } from '@/api/crm'
  const route = useRoute(),
    router = useRouter()
  const review = route.path.startsWith('/finance/')
  const base = review ? '/finance/expense-claims' : '/employee/requests/expenses'
  const reason = ref('')
  const id = ref(route.params.id === 'new' ? 0 : Number(route.params.id))
  const opts = ref<z.infer<typeof optionsSchema>>(),
    record = ref<z.infer<typeof detail>>()
  const form = ref<ClaimForm>({
    expenseDate: taipeiDate(),
    payee: '',
    paymentType: 'advance',
    currency: 'TWD',
    lines: [],
    evidenceIds: []
  })
  let persisted = '',
    submitKey = '',
    submitVersion = 0
  const version = ref(0),
    busy = ref(false),
    ready = ref(false),
    error = ref('')
  const editable = computed(
    () =>
      !review && (!record.value || ['draft', 'returned', 'withdrawn'].includes(record.value.status))
  )
  function addLine() {
    form.value.lines.push({
      summary: '',
      category: '',
      amount: '0',
      allocations: [{ departmentId: opts.value!.me.department_id, projectId: null, amount: '0' }]
    })
  }
  async function refresh() {
    const data = await call(detail, 'expense-claims/' + id.value)
    record.value = data
    version.value = data.version
    form.value = structuredClone(data.content)
    persisted = JSON.stringify(form.value)
  }
  onMounted(async () => {
    try {
      if (!review)
        opts.value = await call(
          optionsSchema,
          'crm-options' + (id.value ? '?claimId=' + id.value : '')
        )
      if (id.value) await refresh()
      else {
        form.value.payee = opts.value!.me.name
        addLine()
      }
      ready.value = true
    } catch (e) {
      error.value = (e as Error).message
    }
  })
  async function work(fn: () => Promise<void>) {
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
  async function save() {
    if (id.value && JSON.stringify(form.value) === persisted) return
    const saved = await call(
      result,
      'expense-claims' + (id.value ? '/' + id.value : ''),
      id.value ? 'PATCH' : 'POST',
      { ...form.value, version: version.value }
    )
    id.value = saved.id
    version.value = saved.version
    persisted = JSON.stringify(form.value)
  }
  async function savedPage() {
    if (route.params.id === 'new')
      await router.replace({ path: base + '/' + id.value, query: route.query })
    else await refresh()
  }
  async function saveDraft() {
    await work(async () => {
      await save()
      await savedPage()
      ElMessage.success('草稿已儲存')
    })
  }
  async function action(name: 'submit' | 'withdraw') {
    await work(async () => {
      if (name === 'submit') {
        if (!form.value.evidenceIds.length) throw Error('請先上傳憑證')
        await save()
        if (submitVersion !== version.value) {
          submitKey = crypto.randomUUID()
          submitVersion = version.value
        }
      }
      await call(
        result,
        'expense-claims/' + id.value + '/actions/' + name,
        'POST',
        { version: version.value },
        name === 'submit' ? submitKey : undefined
      )
      await savedPage()
      ElMessage.success(actionNames[name] + '完成')
    })
  }
  async function upload(file?: File) {
    if (!file) return
    await work(async () => {
      if (file.size > 5242880) throw Error('憑證大小上限為 5 MB')
      await save()
      const data = await new Promise<string>((resolve, reject) => {
        const r = new FileReader()
        r.onload = () => resolve(String(r.result).split(',')[1])
        r.onerror = () => reject(Error('無法讀取檔案'))
        r.readAsDataURL(file)
      })
      const added = await call(
        z.object({ id: z.number(), version: z.number() }),
        'expense-claims/' + id.value + '/evidence',
        'POST',
        { name: file.name, data, version: version.value }
      )
      version.value = added.version
      form.value.evidenceIds.push(added.id)
      await savedPage()
      ElMessage.success('憑證已上傳')
    })
  }
  async function decide(action: 'return' | 'approve') {
    await work(async () => {
      if (action === 'return' && !reason.value.trim()) throw Error('請填寫退回原因')
      await call(result, 'expense-claims/' + id.value + '/actions/' + action, 'POST', {
        version: version.value,
        reason: reason.value
      })
      reason.value = ''
      await refresh()
      ElMessage.success(statusNames[record.value!.status])
    })
  }
  function billingTitle(projectId: number | null) {
    return opts.value?.projects.find((p) => p.id === projectId)?.billing_name
  }
  const filename = (file: number) =>
    record.value?.evidence.find((e) => e.id === file)?.name ?? '憑證 ' + file
  const deptName = (d: number) => opts.value?.departments.find((o) => o.id === d)?.name ?? String(d)
</script>
<template>
  <section class="finance-page">
    <div class="bar">
      <h1>{{ id ? '請款單 #' + id : '新增報銷' }}</h1>
      <el-button @click="router.push({ path: base, query: route.query })">返回列表</el-button>
    </div>
    <p role="alert" v-if="error">{{ error }}</p>
    <template v-if="ready">
      <div class="bar" v-if="record">
        <el-tag>{{ claimStatus(record) }}</el-tag
        ><span>版本 {{ version }}</span>
      </div>
      <ClaimSettlement
        v-if="review && record?.status === 'approved'"
        :record="record"
        @refresh="refresh"
      />
      <el-form label-position="top" :disabled="!editable || busy">
        <el-card shadow="never"
          ><template #header>申請資料</template>
          <div class="grid">
            <el-form-item label="費用發生日"
              ><el-date-picker v-model="form.expenseDate" type="date" value-format="YYYY-MM-DD"
            /></el-form-item>
            <el-form-item label="支付方式"
              ><el-select v-model="form.paymentType"
                ><el-option label="員工代墊" value="advance" /><el-option
                  label="公司付款"
                  value="company" /></el-select
            ></el-form-item>
            <el-form-item label="收款對象"
              ><el-input v-model="form.payee" maxlength="120"
            /></el-form-item>
            <el-form-item label="幣別"
              ><el-input v-model="form.currency" maxlength="3"
            /></el-form-item></div
        ></el-card>
        <el-card shadow="never"
          ><template #header
            ><div class="line-head">
              <h2>費用明細與分攤</h2>
              <el-button v-if="editable" @click="addLine">新增明細</el-button>
            </div></template
          >
          <div v-for="(l, i) in form.lines" :key="i">
            <el-divider content-position="left">明細 {{ i + 1 }}</el-divider>
            <div class="grid">
              <el-form-item label="類別"><el-input v-model="l.category" /></el-form-item
              ><el-form-item label="摘要"><el-input v-model="l.summary" /></el-form-item
              ><el-form-item label="金額"
                ><el-input v-model="l.amount" inputmode="decimal"
              /></el-form-item>
            </div>
            <div v-for="(a, j) in l.allocations" :key="j" class="allocation">
              <el-form-item label="分攤部門"
                ><el-select v-if="editable" v-model="a.departmentId" @change="a.projectId = null"
                  ><el-option
                    v-for="d in opts?.allocationDepartments"
                    :key="d.id"
                    :value="d.id"
                    :label="d.name" /></el-select
                ><span v-else>{{
                  a.departmentName || deptName(a.departmentId)
                }}</span></el-form-item
              >
              <el-form-item label="專案"
                ><el-select
                  v-if="editable"
                  v-model="a.projectId"
                  clearable
                  :value-on-clear="null"
                  placeholder="未指定"
                  ><el-option
                    v-if="a.projectId && !opts?.projects.some((p) => p.id === a.projectId)"
                    :value="a.projectId"
                    :label="a.projectName + '（停用）'" /><el-option
                    v-for="p in opts?.projects.filter((p) => p.department_id === a.departmentId)"
                    :key="p.id"
                    :value="p.id"
                    :label="p.name" /></el-select
                ><span v-else>{{ a.projectName || '—' }}</span></el-form-item
              >
              <el-button
                v-if="editable && form.paymentType === 'company' && billingTitle(a.projectId)"
                link
                @click="form.payee = billingTitle(a.projectId) || ''"
                >帶入客戶帳單抬頭</el-button
              >
              <el-form-item label="分攤金額"
                ><el-input v-model="a.amount" inputmode="decimal" /></el-form-item
              ><el-button v-if="editable" link @click="l.allocations.splice(j, 1)"
                >移除分攤</el-button
              >
            </div>
            <div v-if="editable" class="actions">
              <el-button
                @click="
                  l.allocations.push({
                    departmentId: opts!.me.department_id,
                    projectId: null,
                    amount: '0'
                  })
                "
                >新增分攤</el-button
              ><el-button link type="danger" @click="form.lines.splice(i, 1)">移除明細</el-button>
            </div>
          </div>
        </el-card>
      </el-form>
      <section class="panel">
        <h2>憑證</h2>
        <div v-for="f in form.evidenceIds" :key="f">
          <a v-if="!review || record?.canReadEvidence" :href="evidenceUrl(id, f)">{{
            filename(f)
          }}</a
          ><span v-else>{{ filename(f) }}</span>
          <el-button
            v-if="editable"
            link
            :disabled="busy"
            @click="form.evidenceIds = form.evidenceIds.filter((x) => x !== f)"
            >移除</el-button
          >
        </div>
        <el-upload
          v-if="editable"
          accept=".pdf,.png,.jpg,.jpeg"
          :disabled="busy"
          :auto-upload="false"
          :show-file-list="false"
          :on-change="(file) => upload(file.raw)"
          ><el-button>上傳憑證</el-button
          ><template #tip>PDF、PNG 或 JPEG，每份最多 5 MB</template></el-upload
        >
      </section>
      <div class="actions">
        <template v-if="editable"
          ><el-button :disabled="busy" @click="saveDraft">儲存草稿</el-button
          ><el-button type="primary" :disabled="busy" @click="action('submit')"
            >送審</el-button
          ></template
        >
        <template v-if="!review && record?.status === 'submitted'"
          ><el-button :disabled="busy" @click="action('withdraw')">撤回</el-button></template
        >
      </div>
      <section
        v-if="review && record?.status === 'submitted' && (record.canReturn || record.canApprove)"
        class="panel"
      >
        <h2>審核</h2>
        <label
          >審核意見<el-input
            aria-label="審核意見"
            v-model="reason"
            maxlength="1000"
            placeholder="退回時必填"
        /></label>
        <div class="actions">
          <el-button v-if="record.canReturn" :disabled="busy" @click="decide('return')"
            >退回補件</el-button
          >
          <el-button
            v-if="record.canApprove"
            :disabled="busy"
            type="primary"
            @click="decide('approve')"
            >核准待過帳</el-button
          >
        </div>
      </section>
      <section v-if="record" class="panel">
        <h2>單據歷程</h2>
        <el-collapse
          ><el-collapse-item v-for="h in record.history" :key="h.version" :name="h.version"
            ><template #title
              >v{{ h.version }} · {{ actionNames[h.action] }} · {{ h.actor }} ·
              {{ new Date(h.occurred_at).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' }) }}
              {{ h.reason }}</template
            >
            <p>
              {{ h.snapshot.expenseDate }} · {{ h.snapshot.payee }} ·
              {{ h.snapshot.paymentType === 'advance' ? '員工代墊' : '公司付款' }}
            </p>
            <div v-for="(l, i) in h.snapshot.lines" :key="i">
              <strong
                >{{ l.category }} {{ l.summary }}　{{ h.snapshot.currency }} {{ l.amount }}</strong
              >
              <p v-for="(a, j) in l.allocations" :key="j">
                {{ a.departmentName || deptName(a.departmentId) }} ·
                {{ a.projectName || '未指定專案' }} · {{ a.amount }}
              </p>
            </div>
            <p v-for="f in h.snapshot.evidenceIds" :key="f">
              <a v-if="!review || record?.canReadEvidence" :href="evidenceUrl(id, f)">{{
                filename(f)
              }}</a
              ><span v-else>{{ filename(f) }}</span>
            </p></el-collapse-item
          ></el-collapse
        >
      </section></template
    >
  </section>
</template>
<style scoped src="./expenses.css"></style>
