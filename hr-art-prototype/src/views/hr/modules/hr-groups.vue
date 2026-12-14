<script setup lang="ts">
  import { computed, reactive, ref } from 'vue'
  import { ElMessage, ElMessageBox } from 'element-plus'
  import { useHrStore } from '@/store/modules/hr'
  import {
    createWorkModeDrafts,
    groupReferences,
    groupStatus,
    normalizeGroupInput,
    switchGroupWorkMode,
    validateGroup,
    type GroupInput,
    type WorkModeDrafts
  } from '@/api/hr/groups'
  import type { AttendanceGroup } from '@/types/hr'
  const emit = defineEmits<{
    'manage-time': []
    'manage-calendar': []
  }>()
  const store = useHrStore()
  const dialog = ref(false)
  const viewing = ref(false)
  const input = reactive<GroupInput>({
    code: '',
    name: '',
    familyId: '',
    from: '',
    to: '',
    workMode: 'fixed',
    shift: '',
    locations: [],
    methods: [],
    rules: [],
    eligible: [],
    calendarId: '',
    weeklyRestDays: [0, 6],
    twoDayWeekend: true,
    allowRestDaySchedule: false,
    minimumMonthlyRestDays: 0,
    nationalHolidaySeparate: true,
    holidayMode: '休息',
    flexible: false,
    flexibleMinutes: 0,
    monthlyCorrectionLimit: 3,
    requireWorkLog: false,
    note: ''
  })
  const modeDrafts = reactive<WorkModeDrafts>(createWorkModeDrafts(input))
  const previousMode = ref<AttendanceGroup['workMode']>('fixed')
  const atoms = (kind: string) => store.state.settings.filter((s) => s.kind === kind)
  const atomName = (id: string) => {
    const x = store.state.settings.find((s) => s.id === id)
    return x ? `${x.name} · v${x.version}` : '未選擇'
  }
  const fields = [{ key: 'rules', kind: '打卡規則', label: '打卡規則版本' }] as const
  const check = computed(() => {
    try {
      validateGroup(store.state, input)
      if (!input.calendarId) return '草稿可儲存；發布前必須選擇公司行事曆版本，否則發布會被阻擋。'
      return '檢查通過：可儲存草稿，尚未指派任何員工'
    } catch (e) {
      return (e as Error).message
    }
  })
  function open(copy?: AttendanceGroup, view = false) {
    viewing.value = view
    const next: GroupInput = copy
      ? {
          code: copy.code,
          name: copy.name + (view ? '' : '（新版）'),
          familyId: copy.familyId,
          from: view ? copy.from : store.displayDate,
          to: copy.to,
          workMode: copy.workMode,
          shift: copy.shift,
          locations: [...copy.locations],
          methods: [],
          rules: [...copy.rules],
          eligible: [...copy.eligible],
          calendarId: copy.calendarId || '',
          weeklyRestDays: [...(copy.weeklyRestDays || [])],
          twoDayWeekend: copy.twoDayWeekend ?? true,
          allowRestDaySchedule: copy.allowRestDaySchedule ?? false,
          minimumMonthlyRestDays: copy.minimumMonthlyRestDays ?? 0,
          nationalHolidaySeparate: copy.nationalHolidaySeparate ?? true,
          holidayMode: copy.holidayMode ?? '休息',
          flexible: copy.flexible ?? false,
          flexibleMinutes: copy.flexibleMinutes ?? 0,
          monthlyCorrectionLimit: copy.monthlyCorrectionLimit ?? 3,
          requireWorkLog: copy.requireWorkLog ?? false,
          note: copy.note || ''
        }
      : {
          code: '',
          name: '',
          familyId: '',
          from: store.displayDate,
          to: '',
          workMode: 'fixed',
          shift: '',
          locations: [],
          methods: [],
          rules: [],
          eligible: [],
          calendarId:
            store.state.settings.find((setting) => setting.kind === '公司行事曆')?.id || '',
          weeklyRestDays: [0, 6],
          twoDayWeekend: true,
          allowRestDaySchedule: false,
          minimumMonthlyRestDays: 0,
          nationalHolidaySeparate: true,
          holidayMode: '休息',
          flexible: false,
          flexibleMinutes: 0,
          monthlyCorrectionLimit: 3,
          requireWorkLog: false,
          note: ''
        }
    Object.assign(input, next)
    Object.assign(modeDrafts, createWorkModeDrafts(next))
    previousMode.value = next.workMode
    dialog.value = true
  }
  function run(action: () => void, success: string) {
    try {
      action()
      ElMessage.success(success)
    } catch (e) {
      ElMessage.error((e as Error).message)
    }
  }
  function changeWorkMode(value: string | number | boolean | undefined) {
    const next = value === 'scheduled' ? 'scheduled' : 'fixed'
    switchGroupWorkMode(input, modeDrafts, previousMode.value, next)
    previousMode.value = next
  }
  function save() {
    run(() => {
      store.createGroup(normalizeGroupInput(input))
      dialog.value = false
    }, '值班制度草稿已保存；請檢查並發布')
  }
  async function publish(g: AttendanceGroup) {
    try {
      await ElMessageBox.confirm(
        `發布 ${g.code} v${g.version} 後內容不可修改。此操作不會自動指派員工。`,
        '檢查並發布群組',
        { confirmButtonText: '確認發布', cancelButtonText: '取消' }
      )
      run(() => store.publishGroup(g.id), '群組已發布，可至人員管理個別指派')
    } catch {
      /* Cancel leaves data intact. */
    }
  }
  async function disable(g: AttendanceGroup) {
    const refs = groupReferences(store.state, g.id, store.displayDate)
    try {
      await ElMessageBox.confirm(
        `引用共 ${refs.total} 筆，仍有效 ${refs.effective.length} 筆，未來 ${refs.future.length} 筆。有效引用必須先結束。`,
        '停用群組前檢查',
        { confirmButtonText: '確認停用', cancelButtonText: '取消' }
      )
      run(() => store.disableGroup(g.id), '群組已停用，歷史仍保留')
    } catch {
      /* Cancel leaves data intact. */
    }
  }
</script>
<template>
  <ElCard class="panel mb-5">
    <div class="panel-title"
      ><div><h2>值班制度</h2><p>選用時間、行事曆與打卡點，發布後至人員管理逐人指派。</p></div
      ><div class="flex flex-wrap gap-2"
        ><el-button @click="emit('manage-time')">管理時間版本</el-button
        ><el-button @click="emit('manage-calendar')">管理公司行事曆</el-button
        ><el-button type="primary" @click="open()">新增值班制度</el-button></div
      ></div
    >
    <ArtTable
      height="auto"
      :show-table-header="false"
      :data="store.state.groups"
      empty-text="尚無群組，請先建立原子設定，再組成群組"
    >
      <el-table-column label="值班制度 / 版本" min-width="200"
        ><template #default="{ row }"
          >{{ row.code }} · v{{ row.version }}<br />{{ row.name }}</template
        ></el-table-column
      >
      <el-table-column label="工作制度" width="100"
        ><template #default="{ row }">{{
          row.workMode === 'fixed' ? '否，固定班' : '是，排班制'
        }}</template></el-table-column
      >
      <el-table-column label="有效期間" min-width="180"
        ><template #default="{ row }"
          >{{ row.from }} → {{ row.to || '無期限' }}</template
        ></el-table-column
      >
      <el-table-column label="此日狀態" min-width="150"
        ><template #default="{ row }">{{
          groupStatus(store.state, row, store.displayDate)
        }}</template></el-table-column
      >
      <el-table-column label="引用 / 未來" width="100"
        ><template #default="{ row }"
          >{{ groupReferences(store.state, row.id, store.displayDate).total }} /
          {{ groupReferences(store.state, row.id, store.displayDate).future.length }}</template
        ></el-table-column
      >
      <el-table-column label="操作" min-width="220"
        ><template #default="{ row }"
          ><el-button link @click="open(row, true)">查看</el-button
          ><el-button link @click="open(row)">複製新版本</el-button
          ><el-button
            v-if="row.status === 'draft' && row.active"
            type="primary"
            link
            @click="publish(row)"
            >檢查並發布</el-button
          ><el-button link :disabled="!row.active" @click="disable(row)"
            >停用檢查</el-button
          ></template
        ></el-table-column
      >
    </ArtTable>
    <p class="muted">值班制度版本唯讀。同系列可並存，員工不會自動追隨新版；需逐人換版。</p>
    <el-dialog
      v-model="dialog"
      :title="viewing ? '查看值班制度版本' : '新增值班制度'"
      width="640px"
      destroy-on-close
    >
      <el-form label-position="top" :disabled="viewing"
        ><p class="muted mb-4">依序填寫基本資料、引用已建立的設定，再確認休息與出勤規則。</p>
        <el-divider content-position="left">1. 基本資料與制度</el-divider>
        <div class="grid grid-cols-2 gap-4">
          <el-form-item label="代碼（英數、底線、連字號）"
            ><el-input v-model="input.code" :disabled="!!input.familyId"
          /></el-form-item>
          <el-form-item label="群組名稱"><el-input v-model="input.name" /></el-form-item>
          <el-form-item label="生效日"
            ><el-date-picker
              v-model="input.from"
              type="date"
              format="YYYY/MM/DD"
              value-format="YYYY-MM-DD"
              style="width: 100%" /></el-form-item
          ><el-form-item label="失效日（當日起不適用）"
            ><el-date-picker
              v-model="input.to"
              type="date"
              format="YYYY/MM/DD"
              value-format="YYYY-MM-DD"
              style="width: 100%"
          /></el-form-item> </div
        ><el-form-item label="是否為排班（必填）"
          ><el-radio-group v-model="input.workMode" @change="changeWorkMode"
            ><el-radio value="scheduled">是，採排班制（月曆逐日排休）</el-radio
            ><el-radio value="fixed">否，採固定班（每週固定休息日）</el-radio></el-radio-group
          ></el-form-item
        >
        <el-alert
          :title="
            input.workMode === 'scheduled'
              ? '排班制：使用每月應休天數與逐日排休；固定星期不套用。'
              : '固定班：使用每週固定休息日與行事曆；月排休欄位不套用。'
          "
          type="info"
          :closable="false"
          class="mb-4"
        />
        <el-divider content-position="left">2. 選用已建立的設定</el-divider>
        <p class="muted mb-4"
          >如尚無可用版本，請先至上方「管理時間版本」或「管理公司行事曆」建立並發布；打卡點於「打卡點設定」維護。</p
        >
        <el-form-item label="公司行事曆版本（發布前必選）"
          ><el-select v-model="input.calendarId" clearable placeholder="請先至值班管理建立行事曆"
            ><el-option
              v-for="x in atoms('公司行事曆')"
              :key="x.id"
              :value="x.id"
              :label="atomName(x.id)" /></el-select
        ></el-form-item>
        <p class="mb-4"
          >未補時間或行事曆的舊群組可保留，但產生工作日時會明確阻擋；請建立新版本後逐人換版。</p
        >
        <el-form-item label="主要值班版本"
          ><el-select v-model="input.shift"
            ><el-option
              v-for="x in atoms('班別範本')"
              :key="x.id"
              :value="x.id"
              :label="atomName(x.id)" /></el-select
        ></el-form-item>
        <el-form-item label="允許打卡點（直接引用打卡點版本）"
          ><el-select v-model="input.locations" multiple
            ><el-option
              v-for="point in store.state.clockPoints.filter((item) => item.active)"
              :key="point.id"
              :value="point.id"
              :label="`${point.name} · ${point.methods.join('、')}`" /></el-select
        ></el-form-item>
        <el-form-item v-for="f in fields" :key="f.key" :label="f.label"
          ><el-select v-model="input[f.key]" multiple
            ><el-option
              v-for="x in atoms(f.kind)"
              :key="x.id"
              :value="x.id"
              :label="atomName(x.id)" /></el-select
        ></el-form-item>
        <el-form-item v-if="input.workMode === 'scheduled'" label="排班制可選值班版本"
          ><el-select v-model="input.eligible" multiple
            ><el-option
              v-for="x in atoms('班別範本')"
              :key="x.id"
              :value="x.id"
              :label="atomName(x.id)" /></el-select
        ></el-form-item>
        <el-divider content-position="left">{{
          input.workMode === 'fixed' ? '3. 固定班休息規則' : '3. 排班制月排休規則'
        }}</el-divider>
        <el-checkbox v-if="input.workMode === 'fixed'" v-model="input.twoDayWeekend"
          >週休二日</el-checkbox
        >
        <el-form-item v-if="input.workMode === 'fixed'" label="固定休息日（唯一星期規則）">
          <el-checkbox-group v-model="input.weeklyRestDays">
            <el-checkbox
              v-for="(day, index) in ['日', '一', '二', '三', '四', '五', '六']"
              :key="index"
              :value="index"
              >週{{ day }}</el-checkbox
            >
          </el-checkbox-group>
        </el-form-item>
        <div class="grid grid-cols-2 gap-4">
          <el-form-item v-if="input.workMode === 'scheduled'" label="開啟月排休"
            ><el-switch v-model="input.allowRestDaySchedule" disabled
          /></el-form-item>
          <el-form-item v-if="input.workMode === 'scheduled'" label="每月應休天數（草案）"
            ><el-input-number v-model="input.minimumMonthlyRestDays" :min="0" :max="31"
          /></el-form-item>
          <el-form-item label="國定假日另計"
            ><el-switch v-model="input.nationalHolidaySeparate"
          /></el-form-item>
          <el-form-item label="國定假日模式"
            ><el-radio-group v-model="input.holidayMode"
              ><el-radio value="休息">休息</el-radio
              ><el-radio value="可排班">可排班</el-radio></el-radio-group
            ></el-form-item
          >
        </div>
        <el-divider content-position="left">4. 彈性、補卡與日誌</el-divider>
        <div class="grid grid-cols-2 gap-4">
          <el-form-item label="彈性工時"
            ><el-switch
              v-model="input.flexible"
              @change="!input.flexible && (input.flexibleMinutes = 0)"
          /></el-form-item>
          <el-form-item label="彈性分鐘（0–240）"
            ><el-input-number
              v-model="input.flexibleMinutes"
              :min="0"
              :max="240"
              :disabled="!input.flexible"
          /></el-form-item>
          <el-form-item label="每月補打卡上限（0–31）"
            ><el-input-number v-model="input.monthlyCorrectionLimit" :min="0" :max="31"
          /></el-form-item>
          <el-form-item label="需上傳工作日誌"
            ><el-switch v-model="input.requireWorkLog"
          /></el-form-item>
        </div>
        <el-alert
          title="彈性工時制度草案：目前只作到、退勤各自的容許窗口，不自動順延下班；順延方案與跨日歸屬須由主對話確認後才可定稿。"
          type="warning"
          :closable="false"
          class="mb-4"
        />
        <el-form-item label="備註"><el-input v-model="input.note" type="textarea" /></el-form-item>
        <el-alert
          :title="check"
          :type="check.startsWith('檢查通過') ? 'success' : 'warning'"
          :closable="false"
        /> </el-form
      ><template #footer
        ><el-button @click="dialog = false">{{ viewing ? '關閉' : '取消' }}</el-button
        ><el-button v-if="!viewing" type="primary" @click="save"
          >儲存值班制度草稿</el-button
        ></template
      >
    </el-dialog>
  </ElCard>
</template>
<style lang="scss" scoped>
  @use '../style';
</style>
