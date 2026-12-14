<script setup lang="ts">
  import HrPagedList from '../modules/hr-paged-list.vue'
  import { computed, onMounted, ref, watch } from 'vue'
  import { z } from 'zod'
  import { ElMessage } from 'element-plus'
  import { adminCall, adminMode, uploadEmployeeFile } from '@/api/admin'
  import { request as originalRequest } from '@/api/hr/backend-core'

  import { today } from '@/api/hr/attendance-settings'
  import ProfileFacts from './profile-facts.vue'

  const props = defineProps<{
    employeeId: string
    section: 'compensation' | 'attachments'
    canEdit?: boolean
  }>()
  const sectionTab = ref<'salary' | 'insurance' | 'history'>('salary')
  const editTab = ref<'salary' | 'insurance'>('salary')
  const editable = computed(() => !adminMode || props.canEdit === true)
  function request<T>(schema: z.ZodType<T>, url: string, init?: RequestInit) {
    if (!adminMode) return originalRequest(schema, url, init)
    return adminCall(
      schema,
      url,
      init?.body ? JSON.parse(String(init.body)) : undefined,
      init?.method === 'PUT' ? 'PUT' : 'POST'
    )
  }
  const path = `${adminMode ? 'hr' : '/api/v1'}/employees/${encodeURIComponent(props.employeeId)}/${props.section}`
  const payrollSchema = z.record(z.string(), z.union([z.string(), z.number(), z.null()]))
  const purpose = ref('其他')
  const fileSchema = z.object({
    purpose: z.string(),
    uploadedAt: z.string().nullable(),
    uploadedBy: z.string().nullable(),
    id: z.number(),
    filename: z.string(),
    size: z.number()
  })
  const files = ref<z.infer<typeof fileSchema>[]>([])
  const editing = ref(false)
  const saved = ref<Record<string, string | number | null>>({})
  const draft = ref<Record<string, string | number | null>>({})
  const busy = ref(false)
  const error = ref('')
  const changeReason = ref('')
  const starts = ref(today())
  const versionSchema = z.object({
    starts: z.string().nullable(),
    revision: z.number(),
    details: payrollSchema,
    insuranceDefaults: payrollSchema.optional()
  })
  const historySchema = z.object({
    id: z.number(),
    starts: z.string(),
    actor: z.string().nullable(),
    at: z.string().nullable(),
    details: payrollSchema
  })
  const history = ref<z.infer<typeof historySchema>[]>([])
  const revision = ref(0)
  let originalDetails: Record<string, string | number | null> = {}
  let initialDraft: Record<string, string | number | null> = {}
  let versionRequest = 0
  async function loadVersion() {
    const seq = ++versionRequest
    busy.value = true
    try {
      const data = await request(versionSchema, path + '/version?date=' + starts.value)
      if (seq === versionRequest) {
        originalDetails = { ...data.details }
        initialDraft = { ...data.details, ...data.insuranceDefaults }
        draft.value = { ...initialDraft }
        revision.value = data.revision
      }
    } catch (e) {
      if (seq === versionRequest) {
        editing.value = false
        ElMessage.error((e as Error).message)
      }
    } finally {
      if (seq === versionRequest) busy.value = false
    }
  }
  const salaryFields = [
    ['probationSalary', '試用期薪資'],
    ['regularSalary', '正式薪資'],
    ['meal', '伙食津貼（不含稅）'],
    ['travel', '車資'],
    ['attendanceBonus', '全勤獎金'],
    ['insuranceAllowance', '每月勞健保補貼']
  ] as const
  const insuranceFields = [
    ['laborBase', '勞保投保薪資'],
    ['healthBase', '健保投保金額'],
    ['pensionBase', '勞退月提繳工資'],
    ['laborInsurance', '勞保個人月負擔'],
    ['healthInsurance', '健保個人月負擔（每人）'],
    ['employerLabor', '勞保公司月負擔'],
    ['employerHealth', '健保公司月負擔'],
    ['employerPension', '勞退公司月提繳'],
    ['advanceRate', '墊償費率（%）']
  ] as const
  const chargeFields = insuranceFields.slice(3, 8)
  const rateForm = computed(
    () =>
      draft.value.premiumModel === 'rates' ||
      (!draft.value.premiumModel && !originalDetails.bracket && draft.value.employerLabor == null)
  )
  const estimate = ref<Record<string, number>>({})
  const estimateError = ref('')
  const rateInputs = computed(() => ({
    laborBase: draft.value.laborBase,
    healthBase: draft.value.healthBase,
    pensionBase: draft.value.pensionBase,
    accidentBase: draft.value.accidentBase ?? null,
    accidentRate: draft.value.accidentRate,
    laborShare: draft.value.laborShare ?? 20,
    healthShare: draft.value.healthShare ?? 30
  }))
  watch([rateInputs, starts, editing, rateForm], (_v, _old, cleanup) => {
    estimate.value = {}
    estimateError.value = ''
    if (
      !editing.value ||
      !rateForm.value ||
      !rateInputs.value.laborBase ||
      !rateInputs.value.healthBase ||
      !rateInputs.value.pensionBase ||
      !rateInputs.value.accidentRate
    )
      return
    let active = true
    const timer = setTimeout(async () => {
      try {
        const result = await request(
          z.record(z.string(), z.number()),
          path + '/estimate?date=' + starts.value,
          { method: 'POST', body: JSON.stringify(rateInputs.value) }
        )
        if (active) estimate.value = result
      } catch (e) {
        if (active) estimateError.value = (e as Error).message
      }
    }, 180)
    cleanup(() => {
      active = false
      clearTimeout(timer)
    })
  })
  async function load() {
    busy.value = true
    error.value = ''
    try {
      if (props.section === 'attachments') files.value = await request(fileSchema.array(), path)
      else {
        const [current, versions] = await Promise.all([
          request(payrollSchema, path),
          request(historySchema.array(), path + '/history')
        ])
        saved.value = current
        history.value = versions
      }
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      busy.value = false
    }
  }
  onMounted(load)
  async function editPayroll() {
    editTab.value = sectionTab.value === 'insurance' ? 'insurance' : 'salary'
    starts.value = today()
    changeReason.value = ''
    draft.value = { ...saved.value }
    editing.value = true
    await loadVersion()
  }
  function displaySetting(key: string, value: string | number | null | undefined) {
    if (key === 'latePolicy')
      return value === 'marketingOffice' ? '行銷辦公室（每月 30 分鐘）' : '無月緩衝'
    if (key === 'premiumModel') return value === 'rates' ? '依費率試算' : '核定金額'
    return typeof value === 'number'
      ? value.toLocaleString('zh-TW', { maximumFractionDigits: 6 })
      : value
  }
  function facts(fields: readonly (readonly [string, string])[]) {
    return fields.map(([key, label]) => ({ label, value: displaySetting(key, saved.value[key]) }))
  }
  async function save() {
    const payload = { ...draft.value }
    const keys = ['bracket', ...insuranceFields.map(([key]) => key)]
    const keepEarlierBasis =
      !rateForm.value &&
      !payload.premiumModel &&
      originalDetails.bracket &&
      originalDetails.insuranceMode !== 'employee' &&
      keys.every((key) => initialDraft[key] === payload[key])
    if (keepEarlierBasis) {
      for (const key of keys) {
        if (Object.hasOwn(originalDetails, key)) payload[key] = originalDetails[key]!
        else delete payload[key]
      }
    } else {
      payload.insuranceMode = 'employee'
      delete payload.insuranceGroup
    }
    if (rateForm.value) {
      if (
        !rateInputs.value.accidentRate ||
        !rateInputs.value.laborBase ||
        !rateInputs.value.healthBase ||
        !rateInputs.value.pensionBase
      ) {
        ElMessage.error('請填寫勞保、健保、勞退基數及單位核定職災費率')
        return
      }
      Object.assign(payload, rateInputs.value, { premiumModel: 'rates', insuranceMode: 'employee' })
    }
    if (
      draft.value.payment === '現金+薪轉' &&
      (!Number.isSafeInteger(draft.value.transferAmount) || Number(draft.value.transferAmount) <= 0)
    ) {
      ElMessage.error('請輸入固定薪轉金額（正整數）')
      return
    }
    busy.value = true
    try {
      if (adminMode) {
        if (!changeReason.value.trim()) throw Error('請填寫薪資投保異動原因')
        await adminCall(payrollSchema, path + '/versions', {
          details: payload,
          expectedVersion: revision.value,
          effectiveFrom: starts.value,
          reason: changeReason.value.trim()
        })
      } else
        await request(
          payrollSchema,
          path + '?starts=' + starts.value + '&revision=' + revision.value,
          {
            method: 'PUT',
            body: JSON.stringify(payload)
          }
        )
      await load()
      editing.value = false
      ElMessage.success('已保存薪資投保資料')
    } catch (e) {
      ElMessage.error((e as Error).message)
    } finally {
      busy.value = false
    }
  }
  async function upload(file?: File) {
    if (!file) return
    busy.value = true
    try {
      if (!file.size || file.size > 5 * 1024 * 1024) throw Error('請選擇 5 MiB 以內且有內容的檔案')
      if (adminMode) {
        const selectedPurpose = purpose.value
        const fileId = await uploadEmployeeFile(props.employeeId, file)
        files.value.push(await adminCall(fileSchema, path, { fileId, purpose: selectedPurpose }))
        return
      }
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result).split(',')[1])
        reader.onerror = () => reject(Error('無法讀取檔案'))
        reader.readAsDataURL(file)
      })
      files.value.push(
        await request(fileSchema, path, {
          method: 'POST',
          body: JSON.stringify({ filename: file.name, content: data, purpose: purpose.value })
        })
      )
    } catch (e) {
      ElMessage.error((e as Error).message)
    } finally {
      busy.value = false
    }
  }
  async function download(id: number) {
    try {
      const file = await request(
        z.object({ filename: z.string(), content: z.string() }),
        path + '/' + id
      )
      const url = URL.createObjectURL(
        new Blob([Uint8Array.from(atob(file.content), (c) => c.charCodeAt(0))])
      )
      const link = document.createElement('a')
      link.href = url
      link.download = file.filename
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (e) {
      ElMessage.error((e as Error).message)
    }
  }
</script>
<template>
  <div v-loading="busy">
    <el-alert v-if="error" :title="error" type="error" :closable="false"
      ><el-button @click="load">重試</el-button></el-alert
    >
    <template v-else-if="section === 'attachments'">
      <el-select
        v-if="editable"
        v-model="purpose"
        aria-label="附件用途"
        style="width: 165px; margin-bottom: 12px"
        ><el-option
          v-for="p in ['員工資料表', '加保', '退保', '其他']"
          :key="p"
          :value="p"
          :label="p"
      /></el-select>
      <el-upload
        v-if="editable"
        :accept="adminMode ? '.pdf,.jpg,.jpeg,.png' : undefined"
        :auto-upload="false"
        :show-file-list="false"
        :disabled="busy"
        :on-change="(file) => upload(file.raw)"
        class="profile-upload"
      >
        <el-button type="primary" :loading="busy">上傳附件</el-button>
        <template #tip
          ><span class="el-upload__tip"
            >{{ adminMode ? 'PDF、PNG、JPEG，' : '' }}每份上限 5 MiB</span
          ></template
        >
      </el-upload>
      <HrPagedList :rows="files" v-slot="{ pageRows }"
        ><ArtTable height="auto" scrollbar-always-on :data="pageRows" empty-text="尚無附件"
          ><el-table-column prop="filename" label="檔名" min-width="150" show-overflow-tooltip />
          <el-table-column prop="purpose" label="用途" width="130" />
          <el-table-column label="上傳時間" min-width="188"
            ><template #default="{ row }">{{
              row.uploadedAt
                ? new Date(row.uploadedAt).toLocaleString('zh-TW', {
                    timeZone: 'Asia/Taipei',
                    hour12: false
                  })
                : '—'
            }}</template></el-table-column
          >
          <el-table-column prop="uploadedBy" label="上傳人" min-width="130" />
          <el-table-column prop="size" label="大小（bytes）" min-width="132" /><el-table-column
            label="操作"
            ><template #default="{ row }"
              ><el-button link @click="download(row.id)">下載</el-button></template
            ></el-table-column
          >
        </ArtTable></HrPagedList
      >
    </template>
    <template v-else>
      <div class="payroll-heading">
        <el-tabs v-model="sectionTab" class="profile-nav">
          <el-tab-pane label="薪資" name="salary" />
          <el-tab-pane label="投保" name="insurance" />
          <el-tab-pane label="異動紀錄" name="history" />
        </el-tabs>
        <el-button
          v-if="editable && sectionTab !== 'history'"
          type="primary"
          plain
          :disabled="busy"
          @click="editPayroll"
          >編輯薪資投保</el-button
        >
      </div>
      <ProfileFacts
        v-if="sectionTab === 'salary'"
        :rows="
          facts([
            ['payment', '發放方式'],
            ['bank', '銀行'],
            ['account', '轉帳帳號'],
            ...(saved.payment === '現金+薪轉' ? [['transferAmount', '固定薪轉金額'] as const] : []),
            ['latePolicy', '遲到緩衝'],
            ...salaryFields
          ])
        "
      />
      <ProfileFacts
        v-else-if="sectionTab === 'insurance'"
        :rows="
          facts([
            ['insurer', '投保公司'],
            ['bracket', '投保級距'],
            ['insuranceStarts', '投保起日'],
            ['insuranceEnds', '投保迄日'],
            ...insuranceFields
          ])
        "
      />
      <HrPagedList v-else :rows="history" v-slot="{ pageRows }"
        ><ArtTable height="auto" scrollbar-always-on :data="pageRows" empty-text="尚無薪資投保版本">
          <el-table-column type="expand"
            ><template #default="{ row }"
              ><ProfileFacts
                :rows="
                  [
                    ...salaryFields,
                    ['latePolicy', '遲到緩衝'],
                    ['insuranceStarts', '投保起日'],
                    ['insuranceEnds', '投保迄日'],
                    ['payment', '發放方式'],
                    ['transferAmount', '固定薪轉金額'],
                    ['insurer', '投保公司'],
                    ['premiumModel', '費額計算方式'],
                    ['laborShare', '勞保個人分攤％'],
                    ['healthShare', '健保個人分攤％'],
                    ['accidentRate', '職災費率％'],
                    ['accidentBase', '災保薪資'],
                    ['bracket', '投保級距'],
                    ['dependents', '健保眷屬數'],
                    ['pensionRate', '勞退自提比例'],
                    ...insuranceFields
                  ].map(([key, label]) => ({ label, value: displaySetting(key, row.details[key]) }))
                " /></template
          ></el-table-column>
          <el-table-column prop="starts" label="生效日期" width="125" />
          <el-table-column label="正式薪資" min-width="110"
            ><template #default="{ row }">{{
              row.details.regularSalary?.toLocaleString() ?? '—'
            }}</template></el-table-column
          >
          <el-table-column label="投保級距" min-width="110"
            ><template #default="{ row }">{{
              row.details.bracket || '—'
            }}</template></el-table-column
          >
          <el-table-column label="修改時間" min-width="175"
            ><template #default="{ row }">{{
              row.at
                ? new Date(row.at).toLocaleString('zh-TW', {
                    timeZone: 'Asia/Taipei',
                    hour12: false
                  })
                : '未留存'
            }}</template></el-table-column
          >
          <el-table-column label="修改人"
            ><template #default="{ row }">{{ row.actor || '—' }}</template></el-table-column
          >
        </ArtTable></HrPagedList
      >
    </template>
    <el-dialog
      v-if="section === 'compensation'"
      v-model="editing"
      title="編輯薪資投保"
      class="hr-long-dialog"
      width="min(760px, 94vw)"
      destroy-on-close
    >
      <el-skeleton v-if="busy" :rows="5" animated />
      <el-form v-else label-position="top">
        <el-form-item v-if="adminMode" label="異動原因" required
          ><el-input v-model="changeReason" maxlength="500" placeholder="請填寫異動原因"
        /></el-form-item>
        <el-form-item label="薪資與投保生效日" required
          ><el-date-picker
            v-model="starts"
            value-format="YYYY-MM-DD"
            :clearable="false"
            @change="loadVersion"
        /></el-form-item>
        <el-tabs v-model="editTab">
          <el-tab-pane label="薪資" name="salary">
            <div class="form-grid">
              <el-form-item label="發放方式"
                ><el-select v-model="draft.payment" clearable
                  ><el-option
                    v-for="method in ['現金', '薪轉', '現金+薪轉']"
                    :key="method"
                    :value="method" /></el-select
              ></el-form-item>
              <el-form-item v-if="draft.payment === '現金+薪轉'" label="固定薪轉金額" required
                ><el-input-number
                  :model-value="
                    typeof draft.transferAmount === 'number' ? draft.transferAmount : undefined
                  "
                  @update:model-value="draft.transferAmount = $event ?? null"
                  :min="0"
                  :precision="0"
              /></el-form-item>
              <el-form-item label="銀行"
                ><el-select
                  v-model="draft.bank"
                  filterable
                  allow-create
                  default-first-option
                  clearable
                  ><el-option value="元大商業銀行" /></el-select
              ></el-form-item>
              <el-form-item label="轉帳帳號"
                ><el-input v-model="draft.account" maxlength="120"
              /></el-form-item>
              <el-form-item label="遲到緩衝"
                ><el-select
                  :model-value="draft.latePolicy ?? 'standard'"
                  @update:model-value="draft.latePolicy = $event"
                  ><el-option value="standard" label="無月緩衝" /><el-option
                    value="marketingOffice"
                    label="行銷辦公室（每月 30 分鐘）" /></el-select
              ></el-form-item>
              <el-form-item v-for="[key, label] in salaryFields" :key="key" :label="label"
                ><el-input-number
                  :model-value="typeof draft[key] === 'number' ? Number(draft[key]) : undefined"
                  @update:model-value="draft[key] = $event ?? null"
                  :min="0"
                  :precision="2"
                  :controls="false"
              /></el-form-item>
            </div>
          </el-tab-pane>
          <el-tab-pane label="投保" name="insurance">
            <div class="form-grid">
              <el-form-item label="投保起日"
                ><el-date-picker
                  v-model="draft.insuranceStarts"
                  value-format="YYYY-MM-DD"
                  placeholder="預設依在職期間"
              /></el-form-item>
              <el-form-item label="投保迄日（含當日）"
                ><el-date-picker
                  v-model="draft.insuranceEnds"
                  value-format="YYYY-MM-DD"
                  placeholder="預設依在職期間"
              /></el-form-item>
              <el-form-item label="投保公司"
                ><el-input v-model="draft.insurer" maxlength="120"
              /></el-form-item>
              <el-form-item label="投保級距名稱"
                ><el-input v-model="draft.bracket" maxlength="40" placeholder="可填級距代稱"
              /></el-form-item>
              <el-form-item label="健保眷屬數"
                ><el-input-number
                  :model-value="Number(draft.dependents ?? 0)"
                  @update:model-value="draft.dependents = $event ?? 0"
                  :min="0"
                  :max="20"
                  :precision="0"
              /></el-form-item>
              <el-form-item label="勞退個人自提（%）"
                ><el-input-number
                  :model-value="Number(draft.pensionRate ?? 0)"
                  @update:model-value="draft.pensionRate = $event ?? 0"
                  :min="0"
                  :max="6"
              /></el-form-item>
              <el-form-item label="費額計算方式"
                ><el-radio-group
                  :model-value="rateForm ? 'rates' : 'amounts'"
                  @update:model-value="draft.premiumModel = String($event)"
                >
                  <el-radio-button value="rates">依費率試算</el-radio-button
                  ><el-radio-button value="amounts">使用核定金額</el-radio-button>
                </el-radio-group></el-form-item
              >
              <template v-if="rateForm">
                <el-form-item label="單位核定職災費率（%）" required
                  ><el-input-number
                    v-model="draft.accidentRate as number"
                    :min="0"
                    :max="100"
                    :precision="4"
                    :controls="false"
                /></el-form-item>
                <el-form-item label="災保投保薪資"
                  ><el-input-number
                    v-model="draft.accidentBase as number"
                    :min="1"
                    :controls="false"
                    placeholder="同勞保投保薪資"
                /></el-form-item>
                <el-form-item label="勞保個人分攤（%）"
                  ><el-input-number
                    :model-value="Number(draft.laborShare ?? 20)"
                    @update:model-value="draft.laborShare = $event ?? 20"
                    :min="0"
                    :max="30"
                /></el-form-item>
                <el-form-item label="健保個人分攤（%）"
                  ><el-input-number
                    :model-value="Number(draft.healthShare ?? 30)"
                    @update:model-value="draft.healthShare = $event ?? 30"
                    :min="0"
                    :max="40"
                /></el-form-item>
              </template>
              <el-form-item
                v-for="[key, label] in rateForm
                  ? insuranceFields.filter(([k]) => !chargeFields.some(([c]) => c === k))
                  : insuranceFields"
                :key="key"
                :label="label"
                ><el-input-number
                  :model-value="typeof draft[key] === 'number' ? Number(draft[key]) : undefined"
                  @update:model-value="draft[key] = $event ?? null"
                  :min="0"
                  :precision="key === 'advanceRate' ? 4 : 0"
                  :controls="false"
              /></el-form-item>
            </div>
            <section v-if="rateForm" aria-live="polite"
              ><h3 class="hr-form-stage">整月費額試算</h3>
              <el-alert
                v-if="estimateError"
                :title="estimateError"
                type="warning"
                :closable="false"
              />
              <ProfileFacts
                :rows="chargeFields.map(([key, label]) => ({ label, value: estimate[key] ?? '—' }))"
              />
            </section>
          </el-tab-pane>
        </el-tabs>
      </el-form>
      <template #footer
        ><el-button :disabled="busy" @click="editing = false">取消</el-button>
        <el-button type="primary" :disabled="busy" :loading="busy" @click="save"
          >儲存薪資投保</el-button
        ></template
      >
    </el-dialog>
  </div>
</template>
<style lang="scss" scoped>
  @use '../style';
  .profile-upload {
    margin-bottom: 16px;
  }
  .profile-upload .el-upload__tip {
    margin-left: 12px;
  }
  .payroll-heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 12px;
  }
  .profile-nav {
    flex: 1;
    min-width: 0;
  }
  .profile-nav :deep(.el-tabs__header) {
    margin: 0;
  }
  .profile-nav :deep(.el-tabs__content) {
    display: none;
  }
  @media (max-width: 520px) {
    .payroll-heading {
      flex-wrap: wrap;
      justify-content: flex-end;
    }
    .profile-nav {
      flex-basis: 100%;
    }
  }
  @media (max-width: 600px) {
    .form-grid {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
