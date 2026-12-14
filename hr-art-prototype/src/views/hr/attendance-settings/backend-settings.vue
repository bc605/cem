<script setup lang="ts">
  import AdminQuery from '@/views/workbench/admin-query.vue'
  import AdminTablePanel from '@/views/workbench/admin-table-panel.vue'
  import HrPagedList from "../modules/hr-paged-list.vue"
  import { computed, onMounted, ref } from 'vue'
  import { ElMessage, ElDrawer, ElDialog } from 'element-plus'
  import {
    today,
    newConfig,
    newDutyOptions,
    methodNames,
    type Setting
  } from '@/api/hr/attendance-settings'
  import HrPageHeader from '../modules/hr-page-header.vue'
  import PointFields from './point-fields.vue'
  import LeaveFields from './leave-fields.vue'
  import LeaveGroupFields from './leave-group-fields.vue'
  import DutyFields from './duty-fields.vue'
  import {useAttendanceApi,useAttendanceContext} from '@/api/admin-attendance'
  const api=useAttendanceApi(), ctx=useAttendanceContext()
  const can=(permission:string)=>!ctx||ctx.can(permission)
  const definitions=computed(()=>data.value.filter(s=>!ctx||ctx.matches(s)||(s.companyId===ctx.owner().companyId&&s.departmentId==null)))
  const props = defineProps<{ kind: 'point' | 'leave' | 'duty' }>()
  const titles = { point: '打卡點設定', leave: '假別管理', duty: '值班管理' }
  const nouns = { point: '打卡點', leave: '假別', leaveGroup: '假別群組', duty: '值班制度' }
  const leaveTab = ref<'leave' | 'leaveGroup'>('leave')
  const activeKind = computed(() => (props.kind === 'leave' ? leaveTab.value : props.kind))
  const sideEditor = computed(() => ['leaveGroup', 'duty'].includes(activeKind.value))
  const states = { draft: '草稿', published: '已發布', retired: '停用' }
  const data = ref<Setting[]>([])
  const testPoint = ref<Setting>(),
    testOpen = ref(false),
    testResult = ref(''),
    testMethod = ref<'gps' | 'ip' | 'wifi'>('ip'),
    sampleIp = ref(''),
    sampleSsid = ref(''),
    lat = ref<number>(),
    lon = ref<number>()
  function openTest(s: Setting) {
    if (s.config.kind !== 'point') return
    testPoint.value = s
    testMethod.value = s.config.methods[0]
    sampleIp.value = ''
    sampleSsid.value = ''
    lat.value = undefined
    lon.value = undefined
    testResult.value = ''
    testOpen.value = true
  }
  async function runTest() {
    try {
      const result = await api.testPoint({
        id: testPoint.value?.id,
        method: testMethod.value,
        ip: testMethod.value === 'ip' ? sampleIp.value : undefined,
        ssid: sampleSsid.value,
        lat: lat.value,
        lon: lon.value
      })
      testResult.value = result.passed ? '符合此打卡點條件' : '未符合此打卡點條件'
    } catch (e) {
      testResult.value = (e as Error).message
    }
  }
  const search = ref(''),
    status = ref(''),
    error = ref(''),
    busy = ref(false)
  function resetFilters() {
    search.value = ''
    status.value = ''
  }
  const opened = ref(false),
    readonly = ref(false),
    source = ref<Setting>(),
    copy = ref(false)
  const form = ref({
    name: '',
    starts: today(),
    ends: null as string | null,
    config: newConfig(activeKind.value)
  })
  const filtered = computed(() =>
    data.value.filter(
      (s) =>
        s.config.kind === activeKind.value && (!ctx||ctx.matches(s)) &&
        (!status.value || s.status === status.value) &&
        (s.name + ' ' + s.code).toLowerCase().includes(search.value.toLowerCase())
    )
  )
  async function load() {
    error.value = ''
    try {
      data.value = await api.settings()
    } catch (e) {
      error.value = (e as Error).message
    }
  }
  onMounted(load)
  function open(s?: Setting, mode: 'view' | 'edit' | 'copy' = 'edit') {
    source.value = s
    copy.value = mode === 'copy'
    readonly.value = mode === 'view'
    form.value = s
      ? {
          name: s.name,
          starts: copy.value ? today() : s.starts,
          ends: copy.value ? null : s.ends,
          config: JSON.parse(JSON.stringify(s.config))
        }
      : { name: '', starts: today(), ends: null, config: newConfig(activeKind.value) }
    if (form.value.config.kind === 'duty') {
      form.value.config.options ??= newDutyOptions()
      form.value.config.points = []
      form.value.config.leaves = []
    }
    opened.value = true
  }
  async function perform(action: () => Promise<unknown>, done: string, close?: () => void) {
    if (busy.value) return
    busy.value = true
    try {
      await action()
      close?.()
      await load()
      ElMessage.success(done)
    } catch (e) {
      if (e instanceof Error) ElMessage.error(e.message)
    } finally {
      busy.value = false
    }
  }
  function save() {
    if (!form.value.name.trim() || !form.value.starts)
      return ElMessage.warning('請填寫名稱與生效日')
    const c = form.value.config
    if (form.value.ends && form.value.ends < form.value.starts)
      return ElMessage.warning('失效日不可早於生效日')
    if (c.kind === 'leaveGroup' && c.members.some((m) => !m.name.trim()))
      return ElMessage.warning('請填寫每個假別的名稱')
    if (c.kind === 'leaveGroup' && !c.members.length) return ElMessage.warning('請至少加入一種假別')
    if (c.kind === 'point') {
      c.networks = c.networks.map((v) => v.trim()).filter(Boolean)
      c.ssids = c.ssids.map((v) => v.trim()).filter(Boolean)
    }
    return perform(
      () =>
        api.save(
          {
            ...form.value,
            sourceId: copy.value ? source.value?.id : undefined,
            revision: source.value?.revision
          },
          copy.value ? undefined : source.value?.id
        ),
      '草稿已儲存',
      () => (opened.value = false)
    )
  }
</script>
<template>
  <div class="hr-page"
    ><HrPageHeader :title="titles[kind]"
      ><div
        ><el-button v-if="can('attendance.create')" type="primary" @click="open()">＋ 新增{{ nouns[activeKind] }}</el-button></div
      ></HrPageHeader
    >
    <el-alert v-if="error" type="error" :closable="false" :title="error"
      ><el-button @click="load">重試</el-button></el-alert
    >
    <el-tabs v-if="kind === 'leave'" v-model="leaveTab" @tab-change="resetFilters">
      <el-tab-pane label="假別" name="leave" /><el-tab-pane label="假別群組" name="leaveGroup" />
    </el-tabs>
    <AdminQuery v-if="ctx" @search="load" @reset="resetFilters">
      <slot name="scope" />
      <el-form-item label="關鍵字"><el-input v-model="search" aria-label="搜尋名稱或代碼" placeholder="搜尋名稱或代碼" clearable /></el-form-item>
      <el-form-item label="狀態">
        <el-select v-model="status" clearable aria-label="狀態" placeholder="全部狀態">
          <el-option v-for="(label, key) in states" :key="key" :value="key" :label="label" />
        </el-select>
      </el-form-item>
    </AdminQuery>
    <ElCard v-else class="panel search-panel"
      ><div class="toolbar"
        ><el-input
          v-model="search"
          aria-label="搜尋名稱或代碼"
          placeholder="搜尋名稱或代碼"
          clearable /><el-select v-model="status" clearable aria-label="狀態" placeholder="全部狀態"
          ><el-option
            v-for="(label, key) in states"
            :key="key"
            :value="key"
            :label="label" /></el-select
      ></div>
    </ElCard>
    <AdminTablePanel @refresh="load">
      <template #actions><el-tag effect="plain" round>共 {{ filtered.length }} 筆</el-tag></template>
      <HrPagedList :rows="filtered" v-slot="{ pageRows }"><ArtTable height="auto" :data="pageRows" empty-text="尚無符合的設定"
        ><el-table-column prop="code" label="代碼" width="125" /><el-table-column
          label="名稱／版本"
          min-width="170"
          ><template #default="{ row }"
            ><el-button link type="primary" @click="open(row, 'view')">{{ row.name }}</el-button> ·
            v{{ row.version }}</template
          ></el-table-column
        >
        <el-table-column v-if="kind === 'duty' || (ctx && kind === 'point')" label="套用人數" width="110"
          ><template #default="{ row }">{{ row.appliedCount }} 人</template></el-table-column
        >
        <el-table-column label="有效期間" min-width="185"
          ><template #default="{ row }"
            >{{ row.starts }} ～ {{ row.ends || '不限' }}</template
          ></el-table-column
        >
        <el-table-column label="狀態" width="90"
          ><template #default="{ row }"
            ><el-tag :type="row.status === 'published' ? 'success' : 'info'">{{
              states[row.status as Setting['status']]
            }}</el-tag></template
          ></el-table-column
        >
        <el-table-column label="操作" min-width="205"
          ><template #default="{ row }">
            <template v-if="row.status === 'draft'"
              ><el-button v-if="can('attendance.edit')" link @click="open(row)">編輯</el-button
              ><el-button
                v-if="can('attendance.publish')" link
                type="primary"
                :disabled="busy"
                @click="perform(() => api.status(row, 'published'), '版本已發布')"
                >發布</el-button
              ></template
            >
            <el-button v-if="row.status !== 'draft' && can('attendance.create')" link @click="open(row, 'copy')">建立新版</el-button>
            <el-button v-if="kind === 'point'" link @click="openTest(row)">測試</el-button>
            <el-popconfirm
              v-if="row.status !== 'retired' && can('attendance.publish')"
              title="停用此版本？"
              @confirm="perform(() => api.status(row, 'retired'), '版本已停用')"
              ><template #reference
                ><el-button link type="danger">停用</el-button></template
              ></el-popconfirm
            >
          </template></el-table-column
        ></ArtTable
      ></HrPagedList></AdminTablePanel
    >
    <component
      :is="ctx ? ElDialog : sideEditor ? ElDrawer : ElDialog"
      v-model="opened"
      :title="
        (readonly ? '查看' : copy ? '建立新版' : source ? '編輯' : '新增') + nouns[activeKind]
      "
      v-bind="
        sideEditor && !ctx
          ? { size: 'min(880px, 100vw)', direction: 'rtl' }
          : { width: 'min(860px,96vw)', top: '5vh' }
      "
      class="attendance-editor"
      :class="{ 'hr-long-dialog': !!ctx || (!sideEditor && activeKind === 'leave') }"
      :close-on-click-modal="false"
      destroy-on-close
    >
      <el-form label-position="top" :disabled="readonly || busy"
        ><h3 class="section-title">基本資料</h3>
        <div class="fields"
          ><el-form-item :label="nouns[activeKind] + '名稱'" required
            ><el-input v-model="form.name" maxlength="120"
          /></el-form-item>
          <el-form-item label="生效日" required
            ><el-date-picker
              v-model="form.starts"
              type="date"
              value-format="YYYY-MM-DD"
              :clearable="false"
          /></el-form-item>
          <el-form-item label="失效日"
            ><el-date-picker
              v-model="form.ends"
              type="date"
              value-format="YYYY-MM-DD"
              placeholder="不限" /></el-form-item
        ></div>
        <h3 v-if="form.config.kind === 'point'" class="section-title">打卡方式與驗證條件</h3>
        <h3 v-if="form.config.kind === 'leave'" class="section-title">申請規則</h3>
        <PointFields v-if="form.config.kind === 'point'" :draft="form.config" />
        <LeaveFields
          v-else-if="form.config.kind === 'leave'"
          :draft="form.config"
          @suggest-name="
            (name) => {
              if (!form.name) form.name = name
            }
          " />
        <LeaveGroupFields
          :settings="definitions"
          v-else-if="form.config.kind === 'leaveGroup'"
          :draft="form.config"
          :readonly="readonly" />
        <DutyFields
          v-else-if="form.config.kind === 'duty'"
          :draft="form.config"
          :readonly="readonly"
      /></el-form>
      <template #footer
        ><el-button @click="opened = false">{{ readonly ? '關閉' : '取消' }}</el-button
        ><el-button v-if="!readonly" :loading="busy" type="primary" @click="save"
          >儲存草稿</el-button
        ></template
      ></component
    >
    <el-dialog v-model="testOpen" title="測試打卡點條件" width="min(460px,94vw)"
      ><el-form v-if="testPoint?.config.kind === 'point'" label-position="top"
        ><el-form-item label="測試方式"
          ><el-select v-model="testMethod" @change="testResult = ''"
            ><el-option
              v-for="m in testPoint.config.methods"
              :key="m"
              :label="methodNames[m]"
              :value="m" /></el-select></el-form-item
        ><el-form-item v-if="testMethod === 'ip'" label="測試 IP"
          ><el-input v-model="sampleIp" /></el-form-item
        ><el-form-item v-else-if="testMethod === 'wifi'" label="測試 Wi-Fi 名稱"
          ><el-input v-model="sampleSsid" /></el-form-item
        ><template v-else
          ><el-form-item label="緯度"
            ><el-input-number v-model="lat" :controls="false" /></el-form-item
          ><el-form-item label="經度"
            ><el-input-number v-model="lon" :controls="false" /></el-form-item></template></el-form
      ><p role="status">{{ testResult }}</p
      ><template #footer
        ><el-button @click="testOpen = false">關閉</el-button
        ><el-button type="primary" @click="runTest">測試比對</el-button></template
      ></el-dialog
    >
  </div>
</template>
<style scoped lang="scss">
  @use '../style';
  :global(.attendance-editor.el-drawer .el-drawer__header) {
    margin: 0;
    padding: 18px 24px;
    border-bottom: 1px solid var(--el-border-color-light);
  }
  :global(.attendance-editor.el-drawer .el-drawer__footer) {
    border-top: 1px solid var(--el-border-color-light);
    padding: 14px 24px;
  }
  :global(.attendance-editor.el-drawer .el-drawer__body) {
    padding: 12px clamp(12px, 3vw, 28px) 24px;
    overflow: auto;
  }
  :global(.attendance-editor .el-dialog__body) {
    max-height: 70vh;
    overflow-y: auto;
    padding: 4px 8px 0 0;
  }
  :deep(.section-title) {
    padding-top: 16px;
    border-top: 1px solid var(--el-border-color-light);
    margin: 8px 0 16px;
    color: var(--el-text-color-primary);
    font-size: 15px;
    font-weight: 600;
  }
  .legacy-link {
    margin-right: 16px;
    color: var(--el-text-color-secondary);
    font-size: 13px;
  }
  .fields {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
    gap: 0 14px;
  }
  .fields :deep(.el-date-editor) {
    width: 100%;
  }
</style>
