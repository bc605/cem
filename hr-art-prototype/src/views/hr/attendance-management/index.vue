<script setup lang="ts">
  import HrPagedList from "../modules/hr-paged-list.vue"
  import { computed, reactive, ref } from 'vue'
  import { useRoute } from 'vue-router'
  import { ElMessage, ElMessageBox } from 'element-plus'
  import JournalPaper from './journal-paper.vue'
  import BackendWorkLogs from './backend-work-logs.vue'
  import PersonnelRecords from './personnel-records.vue'
  import { backendCoreEnabled } from '@/api/hr/backend-core'
  import { canVisit } from '@/api/hr/permissions'
  import HrAccessBoundary from '../modules/hr-access-boundary.vue'
  import HrPageHeader from '../modules/hr-page-header.vue'
  import { useHrStore } from '@/store/modules/hr'
  import { useUserStore } from '@/store/modules/user'
  import {
    addManualClock,
    canSubmitWorkLog,
    reviewClockCorrection,
    resolveAttendanceDisplay,
    reviewLeaveRequest,
    reviewScheduleRequest,
    withdrawLeaveRequest
  } from '@/api/hr/proto11'
  import { submitStructuredWorkLog } from '@/api/hr/attendance-contract'

  defineOptions({ name: 'HrAttendanceManagement' })
  const store = useHrStore()
  const userStore = useUserStore()
  const route = useRoute()
  const page = computed(() => String(route.name))
  const titles: Record<string, string> = {
    HrLeaveReview: '請假紀錄',
    HrScheduleReview: '排班審核',
    HrClock: '打卡紀錄',
    HrWorkLogs: '工作日誌',
    HrAttendanceChanges: '修改紀錄'
  }
  const title = computed(() => titles[page.value] || '出勤管理')
  const person = (id: string) =>
    store.state.employees.find((item) => item.id === id)?.name || id || '系統'
  const leaveName = (id: string) =>
    store.state.leaveTypes.find((item) => item.id === id)?.name || id
  const currentDate = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' })
  const currentMonth = currentDate().slice(0, 7)
  const latestClockMonth = computed(
    () =>
      [
        ...store.state.clockEvents.map((item) => item.workDate),
        ...store.state.clockCorrections.map((item) => item.workDate),
        ...store.state.attendance.map((item) => item.date)
      ]
        .filter(Boolean)
        .sort()
        .at(-1)
        ?.slice(0, 7) || currentMonth
  )
  const clockFilters = reactive({
    employeeId: '',
    month: latestClockMonth.value,
    eventType: '全部',
    correctionStatus: ''
  })
  const clockTab = ref(
    store.state.clockEvents.some((item) => item.workDate.startsWith(latestClockMonth.value))
      ? 'events'
      : store.state.clockCorrections.some((item) =>
            item.workDate.startsWith(latestClockMonth.value)
          )
        ? 'corrections'
        : store.state.attendance.some((item) => item.date.startsWith(latestClockMonth.value))
          ? 'history'
          : 'events'
  )
  const clockBaseEvents = computed(() =>
    store.state.clockEvents.filter(
      (item) =>
        (!clockFilters.employeeId || item.employeeId === clockFilters.employeeId) &&
        (!clockFilters.month || item.workDate.startsWith(clockFilters.month))
    )
  )
  const clockBaseCorrections = computed(() =>
    store.state.clockCorrections.filter(
      (item) =>
        (!clockFilters.employeeId || item.employeeId === clockFilters.employeeId) &&
        (!clockFilters.month || item.workDate.startsWith(clockFilters.month))
    )
  )
  const clockRows = computed(() =>
    store.state.attendance
      .filter(
        (item) =>
          (!clockFilters.employeeId || item.employee === clockFilters.employeeId) &&
          (!clockFilters.month || item.date.startsWith(clockFilters.month))
      )
      .map((row) => ({ ...row, ...resolveAttendanceDisplay(store.state, row) }))
      .sort((a, b) => b.date.localeCompare(a.date))
  )
  const operationFilters = reactive({
    employeeId: '',
    month:
      page.value === 'HrWorkLogs'
        ? [
            ...store.state.workLogs.map((item) => item.date),
            ...store.state.clockEvents
              .filter((item) => item.action === '下班')
              .map((item) => item.workDate)
          ]
            .sort()
            .at(-1)
            ?.slice(0, 7) || currentMonth
        : currentMonth,
    status: ''
  })
  const clockEvents = computed(() =>
    clockBaseEvents.value
      .filter((item) => {
        if (clockFilters.eventType === '人工新增') return item.source === '人工新增'
        if (clockFilters.eventType === '正常') return item.scheduleResult === '正常'
        if (clockFilters.eventType === '異常') return item.scheduleResult !== '正常'
        return true
      })
      .map((item) => ({
        ...item,
        pointName:
          store.state.clockPoints.find((point) => point.id === item.clockPointId)?.name || '未記錄'
      }))
      .sort((a, b) => b.workDate.localeCompare(a.workDate) || b.time.localeCompare(a.time))
  )
  const correctionRows = computed(() =>
    clockBaseCorrections.value
      .filter(
        (item) => !clockFilters.correctionStatus || item.status === clockFilters.correctionStatus
      )
      .sort(
        (a, b) => b.workDate.localeCompare(a.workDate) || b.requestedAt.localeCompare(a.requestedAt)
      )
  )
  const clockAnomalyCount = computed(
    () => clockBaseEvents.value.filter((item) => item.scheduleResult !== '正常').length
  )
  const clockPendingCount = computed(
    () => clockBaseCorrections.value.filter((item) => item.status === '待審核').length
  )
  function resetClockFilters() {
    clockFilters.employeeId = ''
    clockFilters.month = latestClockMonth.value
    clockFilters.eventType = '全部'
    clockFilters.correctionStatus = ''
  }
  const showReviewed = ref(false)
  const leaveRows = computed(() =>
    store.state.leaveRequests.filter(
      (item) =>
        (!operationFilters.employeeId || item.employeeId === operationFilters.employeeId) &&
        (!operationFilters.month || item.from.startsWith(operationFilters.month)) &&
        (showReviewed.value || item.status === '待審核')
    )
  )
  const scheduleRows = computed(() =>
    store.state.scheduleRequests.filter(
      (item) =>
        (!operationFilters.employeeId || item.employeeId === operationFilters.employeeId) &&
        (!operationFilters.month || item.month === operationFilters.month) &&
        (!operationFilters.status || item.status === operationFilters.status)
    )
  )
  const workLogRows = computed(() =>
    store.state.workLogs.filter(
      (item) =>
        (!operationFilters.employeeId || item.employeeId === operationFilters.employeeId) &&
        (!operationFilters.month || item.date.startsWith(operationFilters.month)) &&
        (!operationFilters.status || item.status === operationFilters.status)
    )
  )
  const taipeiTime = (value: string) =>
    value
      ? new Intl.DateTimeFormat('zh-TW', {
          timeZone: 'Asia/Taipei',
          dateStyle: 'medium',
          timeStyle: 'medium'
        }).format(new Date(value))
      : '—'
  const leaveBalance = (employeeId: string, leaveTypeId: string) =>
    store.state.leaveLedger
      .filter((item) => item.employeeId === employeeId && item.leaveTypeId === leaveTypeId)
      .reduce((sum, item) => sum + item.hours, 0)

  async function review(kind: 'leave' | 'schedule', id: string, approved: boolean) {
    try {
      const result = await ElMessageBox.prompt(
        `請填寫${approved ? '核准' : '駁回'}意見；決定與時間會保留於修改紀錄。`,
        approved ? '確認核准' : '確認駁回',
        { inputValidator: (value: string) => !!value?.trim() || '審核意見必填' }
      )
      const at = new Date().toISOString()
      if (kind === 'leave') reviewLeaveRequest(store.state, id, approved, result.value, at)
      else reviewScheduleRequest(store.state, id, approved, result.value, at)
      ElMessage.success(approved ? '已核准並寫入正式紀錄' : '已駁回並保留審核紀錄')
    } catch (error) {
      if (error instanceof Error && error.message !== 'cancel') ElMessage.error(error.message)
    }
  }
  async function withdrawLeave(id: string) {
    try {
      const result = await ElMessageBox.prompt('撤銷核准請假會返還額度，請填寫原因。', '撤銷請假', {
        inputValidator: (value: string) => !!value?.trim() || '撤銷原因必填'
      })
      withdrawLeaveRequest(store.state, id, result.value, 'hr', new Date().toISOString())
      ElMessage.success('請假已撤回；若曾核准，額度已返還並留下流水')
    } catch (error) {
      if (error instanceof Error && error.message !== 'cancel') ElMessage.error(error.message)
    }
  }

  async function reviewClock(id: string, approved: boolean) {
    try {
      const result = await ElMessageBox.prompt(
        `請填寫${approved ? '核准' : '駁回'}補卡的意見；原始打卡不會被覆寫。`,
        approved ? '核准補卡' : '駁回補卡',
        { inputValidator: (value: string) => !!value?.trim() || '審核意見必填' }
      )
      reviewClockCorrection(store.state, id, approved, result.value, new Date().toISOString())
      ElMessage.success(approved ? '補卡已核准並保留原始打卡' : '補卡已駁回並保留原始打卡')
    } catch (error) {
      if (error instanceof Error && error.message !== 'cancel') ElMessage.error(error.message)
    }
  }

  const clockDialog = ref(false)
  const manual = reactive({
    employeeId: '',
    date: '',
    action: '上班' as '上班' | '下班',
    time: '',
    reason: ''
  })
  function openManualDialog() {
    manual.employeeId = clockFilters.employeeId
    manual.date = ''
    manual.action = '上班'
    manual.time = ''
    manual.reason = ''
    clockDialog.value = true
  }
  function saveManual() {
    try {
      addManualClock(
        store.state,
        {
          employeeId: manual.employeeId,
          date: manual.date,
          clockIn: manual.action === '上班' ? manual.time : '',
          clockOut: manual.action === '下班' ? manual.time : '',
          reason: manual.reason
        },
        new Date().toISOString()
      )
      clockFilters.employeeId = manual.employeeId
      clockFilters.month = manual.date.slice(0, 7)
      clockFilters.eventType = '全部'
      clockTab.value = 'events'
      clockDialog.value = false
      ElMessage.success('人工打卡已新增一張；原始事件與異常未被覆寫')
    } catch (error) {
      ElMessage.error((error as Error).message)
    }
  }

  const defaultLogEvent = [...store.state.clockEvents]
    .filter(
      (event) =>
        event.action === '下班' &&
        canSubmitWorkLog(store.state, event.employeeId, event.workDate) &&
        !store.state.workLogs.some(
          (item) =>
            item.employeeId === event.employeeId &&
            item.date === event.workDate &&
            item.status === '已提交'
        )
    )
    .sort((a, b) => b.workDate.localeCompare(a.workDate))[0]
  const readLog = ref<(typeof store.state.workLogs)[number]>()
  const logReading = ref(false)
  function openLog(row: (typeof store.state.workLogs)[number]) {
    readLog.value = row
    logReading.value = true
  }
  const logFormOpen = ref(false)
  const log = reactive({
    employeeId: defaultLogEvent?.employeeId || '',
    date: defaultLogEvent?.workDate || '',
    completed: '',
    issues: '',
    nextStep: '',
    attachments: '',
    proxyReason: ''
  })
  const logActor = computed(() => userStore.info.userName || '本機演示管理員')
  const logAllowed = computed(() => canSubmitWorkLog(store.state, log.employeeId, log.date))
  const logHasClockOut = computed(() =>
    store.state.clockEvents.some(
      (event) =>
        event.employeeId === log.employeeId &&
        event.workDate === log.date &&
        event.action === '下班'
    )
  )
  const logAlreadySubmitted = computed(() =>
    store.state.workLogs.some(
      (item) =>
        item.employeeId === log.employeeId && item.date === log.date && item.status === '已提交'
    )
  )
  const logReady = computed(
    () =>
      logAllowed.value &&
      logHasClockOut.value &&
      !logAlreadySubmitted.value &&
      !!log.completed.trim() &&
      !!log.proxyReason.trim()
  )
  const logGuidance = computed(() => {
    if (!log.employeeId || !log.date) return '請先選擇員工與日期。'
    if (!logAllowed.value) return '此員工當日有效值班未要求工作日誌，不能代填。'
    if (!logHasClockOut.value) return '員工尚未完成該日下班打卡，暫不能提交工作日誌。'
    if (logAlreadySubmitted.value) return '該員工當日工作日誌已提交，不可重複建立。'
    if (!log.completed.trim() || !log.proxyReason.trim())
      return '已符合值班與下班條件；請填寫已完成工作及代填原因。'
    return '資料齊全，可以代填並提交工作日誌。'
  })
  function saveLog() {
    try {
      submitStructuredWorkLog(
        store.state,
        {
          employeeId: log.employeeId,
          date: log.date,
          completed: log.completed,
          issues: log.issues,
          nextStep: log.nextStep,
          attachments: log.attachments
            .split(',')
            .map((item) => item.trim())
            .filter(Boolean),
          actor: logActor.value,
          proxyReason: log.proxyReason
        },
        new Date().toISOString()
      )
      log.issues = ''
      log.nextStep = ''
      log.attachments = ''
      log.completed = ''
      log.proxyReason = ''
      operationFilters.employeeId = log.employeeId
      operationFilters.month = log.date.slice(0, 7)
      operationFilters.status = ''
      logFormOpen.value = false
      ElMessage.success('工作日誌已提交並寫入修改紀錄')
    } catch (error) {
      ElMessage.error((error as Error).message)
    }
  }

  const filters = reactive({ entity: '', employeeId: '', date: '' })
  const changes = computed(() =>
    store.state.changeRecords.filter(
      (item) =>
        (!filters.entity || item.entity === filters.entity) &&
        (!filters.employeeId || item.employeeId === filters.employeeId) &&
        (!filters.date || item.date.includes(filters.date))
    )
  )
</script>

<template>
  <div class="hr-page">
    <HrPageHeader
      v-if="
        !(
          backendCoreEnabled &&
          (page === 'HrClock' || page === 'HrLeaveReview' || page === 'HrWorkLogs')
        )
      "
      :title="title"
      :description="
        page === 'HrWorkLogs'
          ? '查閱工作日誌；管理端代填會保留原因、操作者與提交時間。'
          : '審核與異動保留原因、操作者、時間及前後摘要。'
      "
    >
      <el-button
        v-if="
          page === 'HrClock' &&
          !backendCoreEnabled &&
          canVisit(store.role, route.path)
        "
        type="primary"
        @click="openManualDialog"
        >新增人工打卡</el-button
      >
    </HrPageHeader>
    <HrAccessBoundary>
      <PersonnelRecords
        v-if="
          backendCoreEnabled &&
          (page === 'HrClock' || page === 'HrLeaveReview')
        "
        :key="page"
        :mode="page === 'HrClock' ? 'punch' : 'leave'"
      />
      <template v-else-if="page === 'HrLeaveReview'"
        ><ElCard class="panel"
          ><el-alert
            title="核准或駁回皆須填審核意見；月結期間會阻擋變更。"
            type="info"
            :closable="false"
            class="mb-5"
        /></ElCard>
        <el-card class="panel search-panel" shadow="never"
          ><div class="employee-filters"
            ><el-select v-model="operationFilters.employeeId" clearable placeholder="全部員工"
              ><el-option
                v-for="employee in store.state.employees"
                :key="employee.id"
                :label="employee.name"
                :value="employee.id" /></el-select
            ><el-date-picker
              v-model="operationFilters.month"
              type="month"
              format="YYYY年MM月"
              value-format="YYYY-MM"
              aria-label="篩選月份"
            /><el-checkbox v-model="showReviewed">顯示已審核紀錄</el-checkbox></div
          ></el-card
        >
        <ElCard class="panel"
          ><HrPagedList :rows="leaveRows" v-slot="{ pageRows }"><ArtTable height="auto" :show-table-header="false" :data="pageRows">
            <el-table-column label="員工"
              ><template #default="{ row }">{{ person(row.employeeId) }}</template></el-table-column
            >
            <el-table-column label="假別"
              ><template #default="{ row }">{{
                leaveName(row.leaveTypeId)
              }}</template></el-table-column
            >
            <el-table-column label="期間／時數" min-width="180"
              ><template #default="{ row }"
                >{{ row.from }}～{{ row.to }}／{{ row.hours }} 小時</template
              ></el-table-column
            >
            <el-table-column prop="reason" label="理由" />
            <el-table-column prop="status" label="狀態" />
            <el-table-column label="額度影響" min-width="150"
              ><template #default="{ row }"
                >本單
                {{ row.status === '已核准' ? `已扣 ${row.hours}` : `預計扣 ${row.hours}` }}
                小時<br />流水淨額
                {{ leaveBalance(row.employeeId, row.leaveTypeId) }} 小時</template
              ></el-table-column
            >
            <el-table-column prop="opinion" label="審核意見" />
            <el-table-column label="操作" width="140"
              ><template #default="{ row }"
                ><template v-if="row.status === '待審核'"
                  ><el-button type="primary" link @click="review('leave', row.id, true)"
                    >核准</el-button
                  ><el-button link @click="review('leave', row.id, false)"
                    >駁回</el-button
                  ></template
                ><el-button
                  v-else-if="row.status === '已核准'"
                  link
                  type="warning"
                  @click="withdrawLeave(row.id)"
                  >撤銷並返還</el-button
                ><span v-else>已完成</span></template
              ></el-table-column
            >
          </ArtTable></HrPagedList></ElCard
        ></template
      >

      <template v-else-if="page === 'HrScheduleReview'"
        ><ElCard class="panel"
          ><el-alert
            title="排休只安排下月休息日，不選擇上班班別，也不扣特休；核准與後台直接處理共用有效指派、重複、請假及月結驗證。"
            type="info"
            :closable="false"
            class="mb-5"
        /></ElCard>
        <el-card class="panel search-panel" shadow="never"
          ><div class="employee-filters"
            ><el-select v-model="operationFilters.employeeId" clearable placeholder="全部員工"
              ><el-option
                v-for="employee in store.state.employees"
                :key="employee.id"
                :label="employee.name"
                :value="employee.id" /></el-select
            ><el-date-picker
              v-model="operationFilters.month"
              type="month"
              format="YYYY年MM月"
              value-format="YYYY-MM"
              aria-label="篩選月份" /><el-select
              v-model="operationFilters.status"
              clearable
              placeholder="全部狀態"
              ><el-option
                v-for="value in ['待審核', '已核准', '已駁回']"
                :key="value"
                :value="value" /></el-select></div
        ></el-card>
        <ElCard class="panel"
          ><HrPagedList :rows="scheduleRows" v-slot="{ pageRows }"><ArtTable height="auto" :show-table-header="false" :data="pageRows">
            <el-table-column label="員工"
              ><template #default="{ row }">{{ person(row.employeeId) }}</template></el-table-column
            >
            <el-table-column prop="month" label="月份" />
            <el-table-column label="申請排休日" min-width="280"
              ><template #default="{ row }"
                ><div v-for="day in row.days" :key="day.date">{{ day.date }} · 排休</div></template
              ></el-table-column
            >
            <el-table-column prop="reason" label="申請原因" />
            <el-table-column prop="status" label="狀態" />
            <el-table-column label="操作" width="140"
              ><template #default="{ row }"
                ><template v-if="row.status === '待審核'"
                  ><el-button type="primary" link @click="review('schedule', row.id, true)"
                    >核准</el-button
                  ><el-button link @click="review('schedule', row.id, false)"
                    >駁回</el-button
                  ></template
                ><span v-else>{{ row.opinion }}</span></template
              ></el-table-column
            >
          </ArtTable></HrPagedList></ElCard
        ></template
      >

      <template v-else-if="page === 'HrClock'"
        ><ElCard class="panel"
          ><div class="panel-title"
            ><div
              ><h2>打卡紀錄與補卡審核</h2
              ><p>逐張打卡、補卡申請與舊版彙總分開查閱；人工新增不覆寫原始紀錄。</p></div
            ></div
          ></ElCard
        >
        <el-card class="panel search-panel" shadow="never"
          ><div class="clock-filters" aria-label="打卡明細查詢條件">
            <el-select
              v-model="clockFilters.employeeId"
              clearable
              placeholder="全部員工"
              aria-label="篩選員工"
              ><el-option
                v-for="employee in store.state.employees"
                :key="employee.id"
                :label="`${employee.name}（${employee.id}）`"
                :value="employee.id"
            /></el-select>
            <el-date-picker
              v-model="clockFilters.month"
              type="month"
              format="YYYY年MM月"
              value-format="YYYY-MM"
              aria-label="篩選月份"
            />
            <el-select
              v-if="clockTab === 'events'"
              v-model="clockFilters.eventType"
              aria-label="篩選事件類型"
            >
              <el-option
                v-for="value in ['全部', '正常', '異常', '人工新增']"
                :key="value"
                :label="value"
                :value="value"
              />
            </el-select>
            <el-select
              v-if="clockTab === 'corrections'"
              v-model="clockFilters.correctionStatus"
              clearable
              placeholder="全部審核狀態"
              aria-label="篩選補卡狀態"
            >
              <el-option
                v-for="value in ['待審核', '已核准', '已駁回', '已撤回']"
                :key="value"
                :label="value"
                :value="value"
              />
            </el-select>
            <el-button @click="resetClockFilters">重設</el-button>
            <el-button
              :disabled="clockFilters.month === currentMonth"
              @click="clockFilters.month = currentMonth"
              >回本月</el-button
            >
          </div></el-card
        >
        <ElCard class="panel"
          ><el-alert
            v-if="clockFilters.month === latestClockMonth && latestClockMonth !== currentMonth"
            :title="`目前顯示最新有紀錄的 ${latestClockMonth}；本月可使用「回本月」查詢。`"
            type="info"
            :closable="false"
            class="mb-5" />
          <div class="clock-summary" aria-label="查詢結果摘要">
            <el-statistic title="打卡事件" :value="clockBaseEvents.length" />
            <el-statistic title="異常事件" :value="clockAnomalyCount" />
            <el-statistic title="待審補卡" :value="clockPendingCount" />
            <el-statistic title="舊版彙總" :value="clockRows.length" />
          </div>
          <el-tabs v-model="clockTab" class="clock-tabs">
            <el-tab-pane :label="`打卡事件（${clockBaseEvents.length}）`" name="events">
              <div class="clock-section-head">
                <div
                  ><h3>逐張打卡事件</h3
                  ><p>依工作日與打卡時間由新到舊；異常與人工事件保留原判定及原因。</p></div
                >
              </div>
              <HrPagedList :rows="clockEvents" v-slot="{ pageRows }"><ArtTable
                height="auto"
                :show-table-header="false"
                :data="pageRows"
                empty-text="此條件沒有打卡事件；可切換月份、員工或查看舊版彙總"
              >
                <el-table-column label="員工／工作日"
                  ><template #default="{ row }"
                    >{{ person(row.employeeId) }}<br /><small
                      >{{ row.employeeId }} · {{ row.workDate }}</small
                    ></template
                  ></el-table-column
                >
                <el-table-column label="卡別／時間"
                  ><template #default="{ row }"
                    ><el-tag :type="row.action === '上班' ? 'primary' : 'info'" size="small">{{
                      row.action
                    }}</el-tag
                    ><br />{{ row.time }}</template
                  ></el-table-column
                >
                <el-table-column label="打卡點／方式"
                  ><template #default="{ row }"
                    >{{ row.pointName }}<br />{{ row.method }}</template
                  ></el-table-column
                >
                <el-table-column label="驗證"
                  ><template #default="{ row }"
                    >裝置：{{ row.deviceValidation }}<br />授權：{{
                      row.pointAuthorization
                    }}</template
                  ></el-table-column
                >
                <el-table-column label="班表判定" min-width="180"
                  ><template #default="{ row }"
                    ><el-tag
                      :type="row.scheduleResult === '正常' ? 'success' : 'warning'"
                      size="small"
                      >{{ row.scheduleResult }}</el-tag
                    ></template
                  ></el-table-column
                >
                <el-table-column label="來源／操作者／原因" min-width="190"
                  ><template #default="{ row }"
                    ><el-tag :type="row.source === '人工新增' ? 'warning' : 'info'" size="small">{{
                      row.source
                    }}</el-tag
                    ><br />{{ person(row.actor) }}<br /><small v-if="row.reason">{{
                      row.reason
                    }}</small></template
                  ></el-table-column
                >
              </ArtTable></HrPagedList>
            </el-tab-pane>
            <el-tab-pane :label="`補卡審核（${clockBaseCorrections.length}）`" name="corrections">
              <div class="clock-section-head">
                <div
                  ><h3>補卡申請與核定</h3
                  ><p>核定不覆寫原始卡；待審、核准與駁回分別保留紀錄。</p></div
                >
              </div>
              <HrPagedList :rows="correctionRows" v-slot="{ pageRows }"><ArtTable
                height="auto"
                :show-table-header="false"
                :data="pageRows"
                empty-text="此篩選條件沒有補卡申請"
              >
                <el-table-column label="員工／工作日"
                  ><template #default="{ row }"
                    >{{ person(row.employeeId) }}<br /><small
                      >{{ row.employeeId }} · {{ row.workDate }}</small
                    ></template
                  ></el-table-column
                >
                <el-table-column label="卡別／申請時間"
                  ><template #default="{ row }"
                    >{{ row.action }}<br />{{ row.requestedTime }}</template
                  ></el-table-column
                >
                <el-table-column prop="reason" label="原因" />
                <el-table-column label="附件"
                  ><template #default="{ row }">{{
                    row.attachments.join('、') || '—'
                  }}</template></el-table-column
                >
                <el-table-column label="狀態"
                  ><template #default="{ row }"
                    ><el-tag
                      :type="
                        row.status === '待審核'
                          ? 'warning'
                          : row.status === '已核准'
                            ? 'success'
                            : 'info'
                      "
                      size="small"
                      >{{ row.status }}</el-tag
                    ></template
                  ></el-table-column
                >
                <el-table-column label="核定結果" min-width="210"
                  ><template #default="{ row }"
                    >{{ row.approvedTime ? `核准時間 ${row.approvedTime}` : '—' }}<br />{{
                      row.opinion || '待審核'
                    }}<br /><small v-if="row.decidedAt"
                      >{{ person(row.reviewer) }} · {{ taipeiTime(row.decidedAt) }}</small
                    ></template
                  ></el-table-column
                >
                <el-table-column label="操作" width="130"
                  ><template #default="{ row }"
                    ><template v-if="row.status === '待審核'"
                      ><el-button type="primary" link @click="reviewClock(row.id, true)"
                        >核准</el-button
                      ><el-button link @click="reviewClock(row.id, false)"
                        >駁回</el-button
                      ></template
                    ><span v-else>已處理</span></template
                  ></el-table-column
                >
              </ArtTable></HrPagedList>
            </el-tab-pane>
            <el-tab-pane :label="`舊版彙總（${clockRows.length}）`" name="history">
              <el-alert
                title="舊版資料僅供查閱；缺少的打卡點或驗證資料不會補造，也不會改寫原始紀錄。"
                type="info"
                :closable="false"
                class="mb-5"
              />
              <HrPagedList :rows="clockRows" v-slot="{ pageRows }"><ArtTable
                height="auto"
                :show-table-header="false"
                :data="pageRows"
                empty-text="此條件沒有舊版彙總資料"
              >
                <el-table-column prop="date" label="工作日" min-width="130" />
                <el-table-column label="員工" min-width="150"
                  ><template #default="{ row }"
                    >{{ person(row.employee) }}<br /><small>{{ row.employee }}</small></template
                  ></el-table-column
                >
                <el-table-column prop="raw" label="原始摘要" min-width="220" />
                <el-table-column prop="request" label="補登摘要" min-width="220" />
                <el-table-column prop="status" label="既有狀態" min-width="130" />
                <el-table-column prop="decision" label="既有決定" min-width="180" />
              </ArtTable></HrPagedList>
            </el-tab-pane> </el-tabs></ElCard
      ></template>

      <BackendWorkLogs
        v-else-if="page === 'HrWorkLogs' && backendCoreEnabled"
      />
      <template v-else-if="page === 'HrWorkLogs'"
        ><ElCard class="panel"
          ><div class="panel-title"
            ><div><h2>工作日誌紀錄</h2><p>查閱提交紀錄；代填須符合值班與下班打卡條件。</p></div
            ><el-button type="primary" @click="logFormOpen = true">代填工作日誌</el-button></div
          >
          <el-drawer
            v-model="logFormOpen"
            title="代填工作日誌"
            size="min(680px,100vw)"
            :close-on-click-modal="false"
          >
            <el-form class="legacy-journal" label-position="top"
              ><el-form-item label="員工"
                ><el-select v-model="log.employeeId" placeholder="請選擇員工"
                  ><el-option
                    v-for="employee in store.state.employees"
                    :key="employee.id"
                    :label="employee.name"
                    :value="employee.id" /></el-select></el-form-item
              ><el-form-item label="日期"
                ><el-date-picker
                  v-model="log.date"
                  type="date"
                  placeholder="請選擇日期"
                  format="YYYY/MM/DD"
                  value-format="YYYY-MM-DD"
                  aria-label="工作日誌日期" /></el-form-item
              ><JournalPaper
                editing
                :name="person(log.employeeId)"
                :date="log.date"
                v-model:completed="log.completed"
                v-model:issues="log.issues"
                v-model:next-step="log.nextStep"
                ><template #attachments
                  ><el-input
                    v-model="log.attachments"
                    placeholder="附件連結（逗號分隔）" /></template
              ></JournalPaper>
              <el-form-item label="實際操作者"
                ><el-input :model-value="logActor" disabled /></el-form-item
              ><el-form-item label="代填原因（必填）"
                ><el-input
                  v-model="log.proxyReason"
                  placeholder="例如：員工無法自行提交" /></el-form-item
              ><el-form-item class="worklog-submit" label=" "
                ><el-button type="primary" :disabled="!logReady" @click="saveLog"
                  >提交日誌</el-button
                ></el-form-item
              ></el-form
            >
            <el-alert
              :title="logGuidance"
              :type="
                logReady
                  ? 'success'
                  : logAllowed && logHasClockOut && !logAlreadySubmitted
                    ? 'info'
                    : 'warning'
              "
              :closable="false"
              class="mb-5"
            /> </el-drawer
        ></ElCard>
        <el-card class="panel search-panel" shadow="never"
          ><div class="employee-filters"
            ><el-select v-model="operationFilters.employeeId" clearable placeholder="全部員工"
              ><el-option
                v-for="employee in store.state.employees"
                :key="employee.id"
                :label="employee.name"
                :value="employee.id" /></el-select
            ><el-date-picker
              v-model="operationFilters.month"
              type="month"
              format="YYYY年MM月"
              value-format="YYYY-MM"
              aria-label="篩選月份" /><el-select
              v-model="operationFilters.status"
              clearable
              placeholder="全部狀態"
              ><el-option
                v-for="value in ['草稿', '已提交']"
                :key="value"
                :value="value" /></el-select></div
        ></el-card>
        <ElCard class="panel"
          ><HrPagedList :rows="workLogRows" v-slot="{ pageRows }"><ArtTable
            height="auto"
            :show-table-header="false"
            :data="pageRows"
            @row-click="openLog"
            empty-text="此月份尚無符合條件的工作日誌；可調整篩選條件。"
            ><el-table-column prop="date" label="日期" min-width="125" /><el-table-column
              label="員工"
              min-width="110"
              ><template #default="{ row }">{{ person(row.employeeId) }}</template></el-table-column
            ><el-table-column label="工作日誌"
              ><template #default="{ row }"
                ><el-button link type="primary" @click="openLog(row)">閱讀日誌</el-button></template
              ></el-table-column
            ><el-table-column prop="status" label="提交狀態" min-width="105" /><el-table-column
              label="實際操作者"
              min-width="130"
              ><template #default="{ row }">{{
                row.actor || person(row.employeeId)
              }}</template></el-table-column
            ><el-table-column label="可見主管" min-width="110"
              ><template #default="{ row }">{{
                person(row.supervisorId)
              }}</template></el-table-column
            ></ArtTable
          ></HrPagedList></ElCard
        ><el-dialog v-model="logReading" title="工作日誌" width="min(660px,94vw)"
          ><JournalPaper
            v-if="readLog"
            :date="readLog.date"
            :name="person(readLog.employeeId)"
            :completed="readLog.completed || readLog.content"
            :issues="readLog.issues"
            :next-step="readLog.nextStep"
            :attachments="
              readLog.attachments?.length
                ? readLog.attachments
                : readLog.attachment
                  ? [readLog.attachment]
                  : []
            " /></el-dialog
      ></template>

      <template v-else
        ><el-card class="panel search-panel" shadow="never"
          ><div class="employee-filters"
            ><el-select v-model="filters.entity" clearable placeholder="全部類型"
              ><el-option
                v-for="item in ['假別', '班表', '打卡', '補打卡', '工作日誌']"
                :key="item"
                :value="item" /></el-select
            ><el-select v-model="filters.employeeId" clearable placeholder="全部員工"
              ><el-option
                v-for="employee in store.state.employees"
                :key="employee.id"
                :label="employee.name"
                :value="employee.id" /></el-select
            ><el-date-picker
              v-model="filters.date"
              type="month"
              format="YYYY年MM月"
              value-format="YYYY-MM"
              aria-label="篩選月份" /></div
        ></el-card>
        <ElCard class="panel"
          ><HrPagedList :rows="changes" v-slot="{ pageRows }"><ArtTable height="auto" :show-table-header="false" :data="pageRows"
            ><el-table-column prop="entity" label="類型" /><el-table-column label="員工"
              ><template #default="{ row }">{{ person(row.employeeId) }}</template></el-table-column
            ><el-table-column prop="date" label="日期" /><el-table-column
              prop="before"
              label="異動前"
              min-width="180"
            /><el-table-column prop="after" label="異動後" min-width="180" /><el-table-column
              prop="reason"
              label="原因"
              min-width="180"
            /><el-table-column prop="actor" label="操作者" /><el-table-column
              label="台北時間"
              min-width="210"
              ><template #default="{ row }"
                >{{ taipeiTime(row.at) }}<br /><small>{{ row.at }}</small></template
              ></el-table-column
            ></ArtTable
          ></HrPagedList></ElCard
        ></template
      >
    </HrAccessBoundary>

    <el-dialog v-model="clockDialog" title="新增人工打卡" width="min(560px, calc(100vw - 32px))"
      ><el-alert
        title="每次新增一張上班或下班卡；系統會留下操作者與原因，原始事件不會被覆寫。"
        type="info"
        :closable="false"
        class="mb-5"
      />
      <el-form label-position="top"
        ><el-form-item label="員工" required
          ><el-select
            v-model="manual.employeeId"
            filterable
            placeholder="請選擇員工"
            style="width: 100%"
            ><el-option
              v-for="employee in store.state.employees"
              :key="employee.id"
              :label="`${employee.name}（${employee.id}）`"
              :value="employee.id" /></el-select></el-form-item
        ><div class="form-grid"
          ><el-form-item label="工作日" required
            ><el-date-picker
              v-model="manual.date"
              type="date"
              format="YYYY/MM/DD"
              value-format="YYYY-MM-DD"
              aria-label="人工打卡工作日" /></el-form-item
          ><el-form-item label="卡別" required
            ><el-select v-model="manual.action" style="width: 100%"
              ><el-option label="上班" value="上班" /><el-option
                label="下班"
                value="下班" /></el-select></el-form-item
          ><el-form-item label="打卡時間" required
            ><el-input v-model="manual.time" type="time" /></el-form-item></div
        ><el-form-item label="新增原因" required
          ><el-input
            v-model="manual.reason"
            type="textarea"
            :rows="3"
            placeholder="請說明由管理端新增的原因" /></el-form-item></el-form
      ><template #footer
        ><el-button @click="clockDialog = false">取消</el-button
        ><el-button
          type="primary"
          :disabled="!manual.employeeId || !manual.date || !manual.time || !manual.reason.trim()"
          @click="saveManual"
          >新增單張打卡</el-button
        ></template
      ></el-dialog
    >
  </div>
</template>

<style lang="scss" scoped>
  @use '../style';
  .employee-filters {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 12px;
    margin-bottom: 20px;
  }
  .employee-filters :deep(.el-select),
  .employee-filters :deep(.el-date-editor),
  .clock-filters :deep(.el-select),
  .clock-filters :deep(.el-date-editor) {
    min-width: 0;
    width: 100%;
  }
  .worklog-form {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 0 16px;
  }
  .worklog-form :deep(.el-form-item) {
    min-width: 0;
    margin-right: 0;
  }
  .worklog-form :deep(.el-form-item__content),
  .worklog-form :deep(.el-input),
  .worklog-form :deep(.el-select),
  .worklog-form :deep(.el-date-editor) {
    min-width: 0;
    width: 100% !important;
  }
  .worklog-submit {
    grid-column: 1 / -1;
    margin-bottom: 16px;
  }
  .worklog-submit :deep(.el-form-item__label) {
    display: none;
  }
  .worklog-submit :deep(.el-form-item__content) {
    justify-content: flex-end;
  }
  .clock-filters {
    display: grid;
    grid-template-columns: minmax(220px, 1fr) minmax(180px, 220px) auto auto;
    align-items: center;
    gap: 12px;
    margin-bottom: 16px;
  }
  .clock-summary {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 16px;
    padding: 18px 20px;
    border: 1px solid var(--el-border-color-light);
    border-radius: 8px;
    margin-bottom: 20px;
  }
  .clock-tabs {
    margin-top: 4px;
  }
  .clock-section-head {
    display: flex;
    justify-content: space-between;
    align-items: end;
    gap: 16px;
    margin: 12px 0 16px;
  }
  .clock-section-head h3 {
    margin: 0 0 4px;
  }
  .clock-section-head p {
    margin: 0;
    color: var(--el-text-color-secondary);
  }
  .clock-section-head :deep(.el-select) {
    width: 170px;
    flex: 0 0 170px;
  }
  @media (max-width: 900px) {
    .worklog-form,
    .employee-filters {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .clock-filters {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .clock-summary {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  @media (max-width: 600px) {
    .worklog-form,
    .employee-filters {
      grid-template-columns: 1fr;
    }
    .clock-filters {
      grid-template-columns: 1fr 1fr;
    }
    .clock-filters :deep(.el-select),
    .clock-filters :deep(.el-date-editor) {
      grid-column: 1 / -1;
    }
    .clock-section-head {
      align-items: stretch;
      flex-direction: column;
    }
    .clock-section-head :deep(.el-select) {
      width: 100%;
      flex-basis: auto;
    }
    .form-grid {
      grid-template-columns: 1fr;
    }
  }
</style>
