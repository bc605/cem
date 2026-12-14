<script setup lang="ts">
  import { computed, reactive, ref, watch } from 'vue'
  import { useRouter } from 'vue-router'
  import { ElMessage, ElMessageBox } from 'element-plus'
  import { useHrStore } from '@/store/modules/hr'
  import { currentWorkdays } from '@/api/hr/workdays'
  import { formatTaipeiInstant } from '@/api/hr/time-settings'
  import { cloneRecord } from '@/api/hr/clone'
  import type { WorkdayPreview, WorkdayQuery, WorkdayRevision, WorkdaySource } from '@/types/hr'
  const props = defineProps<{ initialEmployee?: string }>()
  const store = useHrStore(),
    router = useRouter()
  const query = reactive<WorkdayQuery>({
    employees: props.initialEmployee ? [props.initialEmployee] : [],
    from: '2026-10-01',
    to: '2026-10-07'
  })
  const preview = ref<WorkdayPreview | null>(null),
    stale = ref(false),
    previewError = ref(''),
    trace = ref<WorkdaySource | null>(null)
  const filter = reactive({ employee: '', from: '', to: '', reason: '' })
  watch(query, () => {
    if (preview.value) {
      preview.value = null
      stale.value = true
    }
  })
  const name = (id: string) => store.state.employees.find((e) => e.id === id)?.name || id
  const version = (id: string) => {
    const s = store.state.settings.find((s) => s.id === id)
    return s ? `${s.name} · v${s.version}` : '未指定'
  }
  const groupName = (id: string) => {
    const g = store.state.groups.find((g) => g.id === id)
    return g ? `${g.code} · v${g.version} · ${g.name}` : '未指定'
  }
  const result = computed(() =>
    currentWorkdays(store.state).filter(
      (w) =>
        (!filter.employee || w.employeeId === filter.employee) &&
        (!filter.from || w.date >= filter.from) &&
        (!filter.to || w.date <= filter.to) &&
        (!filter.reason || w.reason.includes(filter.reason))
    )
  )
  const revisions = computed(() =>
    trace.value
      ? store.state.workdayRevisions.filter(
          (r) => r.employeeId === trace.value!.employeeId && r.date === trace.value!.date
        )
      : []
  )
  const summary = computed(() => {
    const count =
      preview.value?.rows.reduce<Record<string, number>>((a, r) => {
        a[r.category] = (a[r.category] || 0) + 1
        return a
      }, {}) || {}
    return Object.entries(count)
      .map(([k, v]) => `${k} ${v} 筆`)
      .join(' · ')
  })
  function load() {
    preview.value = null
    previewError.value = ''
    try {
      preview.value = store.previewExpected(query)
      stale.value = false
    } catch (e) {
      stale.value = true
      previewError.value = (e as Error).message
      ElMessage.error((e as Error).message)
    }
  }
  async function save() {
    if (!preview.value) return
    const shown = cloneRecord(preview.value)
    try {
      await ElMessageBox.confirm(
        `${summary.value}。只保存已顯示的差異；錯誤／已鎖定會阻擋整批。`,
        '確認產生應出勤日',
        { confirmButtonText: '確認保存工作日', cancelButtonText: '取消' }
      )
      const count = store.saveExpected(shown, query)
      preview.value = store.previewExpected(query)
      ElMessage.success(`已保存 ${count} 筆工作日修訂；歷史出勤與薪資快照未變更`)
    } catch (e) {
      if (e instanceof Error) ElMessage.error(e.message)
    }
  }
  function inspect(row: WorkdayRevision) {
    trace.value = row
  }
</script>
<template>
  <div>
    <h3>自動推導固定工作日</h3
    ><p class="my-4"
      >依範本與公司行事曆推導整段日期，不需逐日手建。日期含起訖日，時區
      Asia/Taipei。9月既有月結保持鎖定，可使用10月示範未月結流程。</p
    >
    <el-form label-position="top"
      ><el-form-item label="選取個別員工"
        ><el-select v-model="query.employees" multiple placeholder="請選擇員工"
          ><el-option
            v-for="e in store.state.employees"
            :key="e.id"
            :value="e.id"
            :label="`${e.name}（${e.id}）`" /></el-select></el-form-item
      ><div class="grid grid-cols-2 gap-4"
        ><el-form-item label="起始工作日期"
          ><el-date-picker
            v-model="query.from"
            type="date"
            format="YYYY/MM/DD"
            value-format="YYYY-MM-DD"
            style="width: 100%" /></el-form-item
        ><el-form-item label="結束工作日期"
          ><el-date-picker
            v-model="query.to"
            type="date"
            format="YYYY/MM/DD"
            value-format="YYYY-MM-DD"
            style="width: 100%" /></el-form-item></div
      ><el-button type="primary" @click="load">預覽應出勤日</el-button></el-form
    >
    <el-alert
      v-if="stale"
      :title="
        previewError
          ? '重查失敗，舊預覽已清除：' + previewError
          : '選取條件已改變，舊預覽已過期；尚未保存，請重新預覽。'
      "
      type="warning"
      :closable="false"
      class="mt-5"
    />
    <template v-if="preview"
      ><div class="flex justify-between items-center my-5"
        ><p>{{ summary }}</p
        ><div
          ><el-button @click="preview = null">取消預覽</el-button
          ><el-button type="primary" @click="save">確認此批工作日</el-button></div
        ></div
      ><ArtTable
        height="auto"
        :show-table-header="false"
        :data="preview.rows"
        empty-text="沒有預覽结果"
        max-height="460"
        ><el-table-column label="員工" width="100"
          ><template #default="{ row }">{{ name(row.employeeId) }}</template></el-table-column
        ><el-table-column prop="date" label="工作日期" width="115" /><el-table-column
          prop="category"
          label="預覽結果"
          width="110"
        /><el-table-column label="差異（原→新）" min-width="140"
          ><template #default="{ row }"
            >{{ row.previous?.minutes ?? '—' }} → {{ row.candidate?.minutes ?? '—' }} 分鐘</template
          ></el-table-column
        ><el-table-column
          prop="reason"
          label="判斷來源／處理方式"
          min-width="320"
        /><el-table-column label="追溯" width="150"
          ><template #default="{ row }"
            ><el-button v-if="row.candidate" link @click="trace = row.candidate">查看來源</el-button
            ><el-button v-if="row.category === '不適用'" link @click="router.push('/hr/schedule')"
              >排班管理</el-button
            ></template
          ></el-table-column
        ></ArtTable
      ></template
    >
    <el-divider /><h3>已保存工作日與修訂</h3>
    <el-card shadow="never" class="mb-4 search-panel"
      ><div class="grid grid-cols-4 gap-4 my-4"
        ><el-select
          v-model="filter.employee"
          aria-label="結果員工篩選"
          clearable
          placeholder="所有員工"
          ><el-option
            v-for="e in store.state.employees"
            :key="e.id"
            :value="e.id"
            :label="e.name" /></el-select
        ><el-date-picker
          v-model="filter.from"
          type="date"
          format="YYYY/MM/DD"
          value-format="YYYY-MM-DD"
          aria-label="結果起日"
          style="width: 100%" /><el-date-picker
          v-model="filter.to"
          type="date"
          format="YYYY/MM/DD"
          value-format="YYYY-MM-DD"
          aria-label="結果迄日"
          style="width: 100%" /><el-input
          v-model="filter.reason"
          placeholder="篩選來源原因"
          clearable /></div
    ></el-card>
    <ArtTable
      height="auto"
      :show-table-header="false"
      :data="result"
      empty-text="尚無已保存工作日或無符合篩選的資料"
      ><el-table-column label="員工"
        ><template #default="{ row }">{{ name(row.employeeId) }}</template></el-table-column
      ><el-table-column prop="date" label="工作日期" /><el-table-column label="目前結果"
        ><template #default="{ row }">{{
          row.outcome === 'work' ? '應出勤' : '已取消應出勤'
        }}</template></el-table-column
      ><el-table-column prop="minutes" label="工時分鐘" /><el-table-column
        prop="revision"
        label="修訂"
      /><el-table-column prop="reason" label="來源原因" min-width="240" /><el-table-column
        label="操作"
        ><template #default="{ row }"
          ><el-button link @click="inspect(row)">追溯版本</el-button></template
        ></el-table-column
      ></ArtTable
    >
    <el-drawer
      :model-value="!!trace"
      title="工作日來源與不可變修訂"
      size="680px"
      @close="trace = null"
      ><template v-if="trace"
        ><el-descriptions :column="1" border
          ><el-descriptions-item label="員工／工作日期"
            >{{ name(trace.employeeId) }} / {{ trace.date }}</el-descriptions-item
          ><el-descriptions-item label="公司時區">{{ trace.timezone }}</el-descriptions-item
          ><el-descriptions-item label="預期開始（Asia/Taipei）">{{
            formatTaipeiInstant(trace.expectedStart, trace.date)
          }}</el-descriptions-item
          ><el-descriptions-item label="預期結束（Asia/Taipei）">{{
            formatTaipeiInstant(trace.expectedEnd, trace.date)
          }}</el-descriptions-item
          ><el-descriptions-item label="工時分鐘">{{
            trace.minutes ?? '不適用'
          }}</el-descriptions-item
          ><el-descriptions-item label="群組版本">{{
            groupName(trace.groupId)
          }}</el-descriptions-item
          ><el-descriptions-item label="值班時間版本">{{
            version(trace.timeSettingId)
          }}</el-descriptions-item
          ><el-descriptions-item label="公司行事曆版本">{{
            version(trace.calendarId)
          }}</el-descriptions-item
          ><el-descriptions-item label="判斷來源">{{
            trace.reason
          }}</el-descriptions-item></el-descriptions
        >
        <ArtTable
          height="auto"
          :show-table-header="false"
          :data="revisions"
          empty-text="此日尚無保存修訂"
          class="mt-5"
          ><el-table-column prop="revision" label="修訂" width="65" /><el-table-column
            prop="generatedAt"
            label="產生時間"
            min-width="190" /><el-table-column prop="actor" label="角色" /><el-table-column
            prop="reason"
            label="修訂原因"
            min-width="200"
        /></ArtTable>
        <el-collapse class="mt-5"
          ><el-collapse-item title="來源指紋（供追溯）">
            <pre style="white-space: pre-wrap; overflow-wrap: anywhere">{{
              trace.fingerprint
            }}</pre>
          </el-collapse-item></el-collapse
        >
      </template></el-drawer
    >
  </div>
</template>
