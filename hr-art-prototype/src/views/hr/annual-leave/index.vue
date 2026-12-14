<script setup lang="ts">
  import AdminQuery from '@/views/workbench/admin-query.vue'
  import AdminTablePanel from '@/views/workbench/admin-table-panel.vue'
  import HrPagedList from "../modules/hr-paged-list.vue"
  import { computed, onMounted, ref } from 'vue'
  import { ElMessage } from 'element-plus'
  import HrAccessBoundary from '../modules/hr-access-boundary.vue'
  import HrPageHeader from '../modules/hr-page-header.vue'
  import {useAttendanceApi,useAttendanceContext} from '@/api/admin-attendance'
  const api=useAttendanceApi(), ctx=useAttendanceContext(), readonly=ref(false)
  import { today } from '@/api/hr/attendance-settings'
  import {
    annualConfig,
    annualPeriod,
    standardAnnual,
    statutoryDays,
    type AnnualConfig
  } from '../../../../../backend/src/annual-entitlement'
  type Data = Awaited<ReturnType<typeof api.annualPolicies>>
  type Row = Data['rules'][number]
  const data = ref<Data>({ rules: [] }),
    keyword = ref(''),
    opened = ref(false),
    busy = ref(false),
    error = ref(''),
    formError = ref('')
  const editing = ref(false),
    ruleName = ref(''),
    ruleId = ref<number>(),
    starts = ref(today()),
    config = ref<AnnualConfig>(structuredClone(standardAnnual)),
    revision = ref<number>()
  const hire = ref(''),
    when = ref(today())
  const list = computed(() => data.value.rules.filter((r) => (!ctx||ctx.matches(r)) && r.name.includes(keyword.value.trim())))
  const bands = ['滿 6 個月', '滿 1 年', '滿 2 年', '滿 3 年', '滿 5 年', '滿 10 年']
  const modes = { anniversary: '週年制', calendar: '曆年制' }
  const estimate = computed(() =>
    hire.value &&
    when.value &&
    when.value >= hire.value &&
    annualConfig.safeParse(config.value).success
      ? annualPeriod(hire.value, when.value, config.value)
      : null
  )
  async function load() {
    error.value = ''
    try {
      data.value = await api.annualPolicies()
    } catch (e) {
      error.value = (e as Error).message
    }
  }
  onMounted(load)
  function open(row?: Row,copy=false,view=false) {
    readonly.value=view
    editing.value = !copy && !!row?.revision
    ruleName.value = row?.name ?? ''
    ruleId.value = copy?undefined:row?.id
    starts.value = (!copy && row?.starts) || today()
    revision.value = copy?undefined:row?.revision
    config.value = JSON.parse(JSON.stringify(row?.config ?? standardAnnual))
    hire.value = ''
    when.value = today()
    formError.value = ''
    opened.value = true
  }
  async function save() {
    if (busy.value) return
    formError.value = ''
    const parsed = annualConfig.safeParse(config.value)
    if (!ruleName.value.trim() || !starts.value) {
      formError.value = '請填寫規則名稱與生效日'
      return
    }
    if (!parsed.success) {
      formError.value = parsed.error.issues[0]?.message || '請核對規則'
      return
    }
    busy.value = true
    try {
      await api.saveAnnual({
        name: ruleName.value.trim(),
        id: ruleId.value,
        starts: starts.value,
        config: parsed.data,
        revision: revision.value
      })
      opened.value = false
      ElMessage.success('已儲存特休規則')
      await load()
    } catch (e) {
      if (e instanceof Error) formError.value = e.message
    } finally {
      busy.value = false
    }
  }
</script>
<template>
  <main
    ><HrPageHeader title="特休管理"
      ><el-button v-if="!ctx||ctx.can('attendance.create')" type="primary" @click="open()">新增特休規則</el-button></HrPageHeader
    ><component :is="ctx ? 'div' : HrAccessBoundary">
      <AdminQuery v-if="ctx" @search="load" @reset="keyword = ''">
        <slot name="scope" />
        <el-form-item label="關鍵字"><el-input v-model="keyword" placeholder="搜尋規則名稱" clearable /></el-form-item>
      </AdminQuery>
      <el-card v-else class="mb-4" shadow="never"
        ><el-input v-model="keyword" placeholder="搜尋規則名稱" clearable style="max-width: 300px"
      /></el-card>
      <AdminTablePanel @refresh="load">
        <template #actions><el-tag effect="plain" round>共 {{ list.length }} 筆</el-tag></template>
        <el-alert v-if="error" :title="error" type="error"
          ><el-button link @click="load">重試</el-button></el-alert
        ><HrPagedList :rows="list" v-slot="{ pageRows }"><ArtTable height="auto" :data="pageRows" empty-text="尚無符合條件的特休規則">
          <el-table-column prop="name" label="規則名稱" min-width="180" /><el-table-column
            label="計算方式"
            ><template #default="{ row }">{{
              modes[row.config.mode as AnnualConfig['mode']]
            }}</template></el-table-column
          >
          <el-table-column label="生效日"
            ><template #default="{ row }">{{ row.starts || '法定預設' }}</template></el-table-column
          >
          <el-table-column label="滿一年天數"
            ><template #default="{ row }">{{ row.config.days[1] }} 天</template></el-table-column
          >
          <el-table-column label="操作" min-width="180"
            ><template #default="{ row }"
              ><el-button v-if="ctx" link @click="open(row,false,true)">查看</el-button><el-button v-if="ctx?.can('attendance.create')" link @click="open(row,true)">建立新版</el-button><el-button v-if="!ctx||ctx.can('attendance.edit')" link type="primary" @click="open(row)">{{
                row.revision ? '編輯' : '自訂規則'
              }}</el-button></template
            ></el-table-column
          ></ArtTable
        ></HrPagedList></AdminTablePanel
      >
      <el-dialog
        v-model="opened"
        :title="readonly ? '查看特休規則' : editing ? '編輯特休規則' : '新增特休規則'"
        width="min(880px,94vw)"
        class="hr-long-dialog"
        destroy-on-close
        :close-on-click-modal="false"
      >
        <el-form :disabled="readonly" label-position="top"
          ><h3 class="hr-form-stage">基本資料</h3
          ><div class="fields"
            ><el-form-item label="規則名稱" required
              ><el-input v-model="ruleName" maxlength="160"
            /></el-form-item>
            <el-form-item label="生效日" required
              ><el-date-picker
                v-model="starts"
                value-format="YYYY-MM-DD"
                :disabled="editing"
                :clearable="false" /></el-form-item
          ></div>
          <el-form-item label="特休計算方式"
            ><el-radio-group v-model="config.mode"
              ><el-radio-button value="anniversary">週年制（依到職日）</el-radio-button
              ><el-radio-button value="calendar"
                >曆年制（每年一月起）</el-radio-button
              ></el-radio-group
            ></el-form-item
          >
          <div class="rule-layout"
            ><section class="rule-card"
              ><h3>年資與給假天數</h3>
              <div class="tier" v-for="(label, i) in bands" :key="label"
                ><label :for="'annual-band-' + i">{{ label }}</label
                ><div
                  ><el-input-number
                    :id="'annual-band-' + i"
                    :aria-label="label + '給假天數'"
                    v-model="config.days[i]"
                    :min="statutoryDays[i]"
                    :max="365"
                    controls-position="right"
                  /><span>天</span></div
                ></div
              ></section
            >
            <div class="rule-side"
              ><section class="rule-card"
                ><h3>滿十年後</h3>
                <div class="tier"
                  ><label for="annual-increment">每年加給</label
                  ><div
                    ><el-input-number
                      id="annual-increment"
                      v-model="config.increment"
                      :min="1"
                      controls-position="right"
                    /><span>天</span></div
                  ></div
                >
                <div class="tier"
                  ><label for="annual-cap">最高天數</label
                  ><div
                    ><el-input-number
                      id="annual-cap"
                      v-model="config.cap"
                      :min="30"
                      controls-position="right"
                    /><span>天</span></div
                  ></div
                ></section
              >
              <section class="rule-card preview"
                ><h3>額度試算</h3
                ><el-form-item label="到職日"
                  ><el-date-picker v-model="hire" value-format="YYYY-MM-DD" /></el-form-item
                ><el-form-item label="試算日"
                  ><el-date-picker v-model="when" value-format="YYYY-MM-DD"
                /></el-form-item>
                <output v-if="estimate"
                  >當期已取得 <strong>{{ Number(estimate.days.toFixed(4)) }}</strong> 天</output
                ></section
              ></div
            ></div
          >
          <el-alert v-if="formError" :title="formError" type="error" :closable="false"
        /></el-form>
        <template #footer
          ><el-button @click="opened = false">取消</el-button
          ><el-button v-if="!readonly" type="primary" :loading="busy" @click="save">儲存</el-button></template
        ></el-dialog
      ></component
    ></main
  >
</template>
<style scoped>
  .rule-layout {
    display: grid;
    grid-template-columns: 1.1fr 1fr;
    gap: 16px;
    align-items: start;
  }
  .rule-side {
    display: grid;
    gap: 14px;
  }
  .rule-card {
    border: 1px solid var(--el-border-color-light);
    border-radius: 8px;
    padding: 14px 16px;
  }
  .rule-card h3 {
    margin: 0 0 8px;
    font-size: 15px;
    font-weight: 600;
  }
  .tier {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 0;
    border-top: 1px solid var(--el-border-color-lighter);
  }
  .tier div {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .tier .el-input-number {
    width: 96px;
  }
  .tier span {
    color: var(--el-text-color-secondary);
  }
  .preview {
    background: var(--el-fill-color-light);
  }
  .preview :deep(.el-date-editor) {
    width: 100%;
  }
  .preview :deep(.el-form-item) {
    margin-bottom: 9px;
  }
  .preview output {
    display: block;
    padding-top: 8px;
    color: var(--el-color-primary);
  }
  .preview strong {
    font-size: 22px;
  }
  .tier label {
    font-weight: 500;
  }
  @media (max-width: 650px) {
    .rule-layout {
      grid-template-columns: minmax(0, 1fr);
    }
  }

  .fields {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
    gap: 0 16px;
  }
  .fields :deep(.el-input-number),
  .fields :deep(.el-date-editor) {
    width: 100%;
  }
</style>
