<script setup lang="ts">
  import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
  import BackendAttendance from './backend-attendance.vue'
  import { backendCoreEnabled } from '@/api/hr/backend-core'
  import { useRoute } from 'vue-router'
  const portalRoute = useRoute()
  import { ElMessage } from 'element-plus'
  import {
    canSubmitWorkLog,
    recordEmployeeClock,
    resolveAttendanceDisplay,
    submitClockCorrection
  } from '@/api/hr/proto11'
  import { useHrStore } from '@/store/modules/hr'
  import type { ClockMethod } from '@/types/hr'
  import {
    correctionUsage,
    resolveAttendancePolicy,
    submitStructuredWorkLog
  } from '@/api/hr/attendance-contract'

  defineOptions({ name: 'EmployeeAttendancePortal' })

  const store = useHrStore()
  const employeeId = 'A0012'
  const taipeiToday = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' })
  const today = ref(taipeiToday())
  const refreshDate = () => {
    today.value = taipeiToday()
  }
  onMounted(() => document.addEventListener('visibilitychange', refreshDate))
  onBeforeUnmount(() => document.removeEventListener('visibilitychange', refreshDate))
  const employee = computed(() => store.state.employees.find((item) => item.id === employeeId))
  const workDate = computed(() => {
    const latest = [...store.state.clockEvents]
      .filter((item) => item.employeeId === employeeId)
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))[0]
    return latest?.action === '上班' ? latest.workDate : today.value
  })
  const todayRecord = computed(() =>
    store.state.attendance.find(
      (item) =>
        item.employee === employeeId && item.date === workDate.value && item.source === '原始'
    )
  )
  const display = computed(() =>
    todayRecord.value ? resolveAttendanceDisplay(store.state, todayRecord.value) : null
  )
  const policy = computed(() => {
    try {
      return resolveAttendancePolicy(store.state, employeeId, workDate.value)
    } catch {
      return null
    }
  })
  const accessIssue = computed(() => {
    if (!employee.value || employee.value.status !== '在職')
      return '帳號沒有可用的在職身分，請聯絡人資。'
    if (!policy.value) return '此工作日沒有已發布且有效的個人值班指派，請聯絡人資。'
    if (!policy.value.authorizedPointIds.length) return '此值班沒有可用的授權打卡點，請聯絡人資。'
    return ''
  })
  const activePoints = computed(() =>
    store.state.clockPoints.filter(
      (item) => item.active && policy.value?.authorizedPointIds.includes(item.id)
    )
  )
  const clock = reactive({
    pointId: employee.value?.location || activePoints.value[0]?.id || '',
    method: 'GPS 定位' as ClockMethod,
    outsideWindow: false
  })
  const correction = reactive({
    action: '上班' as '上班' | '下班',
    time: '09:00',
    reason: '',
    attachment: ''
  })
  const correctionOpen = ref(false)
  const log = reactive({ completed: '', issue: '', nextStep: '', attachment: '' })
  const simulateLogFailure = ref(false)
  const logSubmissionState = ref<'草稿' | '處理中' | '提交失敗' | '已提交'>('草稿')
  const point = computed(() => activePoints.value.find((item) => item.id === clock.pointId))
  const pointMethods = computed(() => point.value?.methods || [])
  const workLogRequired = computed(() => canSubmitWorkLog(store.state, employeeId, workDate.value))
  const hasSubmittedLog = computed(() =>
    store.state.workLogs.some(
      (item) => item.employeeId === employeeId && item.date === workDate.value
    )
  )
  const latestCorrection = computed(() =>
    [...store.state.clockCorrections]
      .reverse()
      .find((item) => item.employeeId === employeeId && item.workDate === workDate.value)
  )
  const usage = computed(() => {
    try {
      return correctionUsage(store.state, employeeId, today.value.slice(0, 7))
    } catch {
      return { used: 0, limit: 0, remaining: 0 }
    }
  })
  const canWriteLog = computed(
    () => Boolean(todayRecord.value?.clockOut) && workLogRequired.value && !hasSubmittedLog.value
  )
  const status = computed(() => {
    if (!todayRecord.value?.clockIn) return '尚未上班打卡'
    if (!todayRecord.value.clockOut)
      return latestCorrection.value?.status === '待審核' ? '補卡審核中' : '已上班，值班中'
    if (workLogRequired.value && !hasSubmittedLog.value) return '已下班，待提交工作日誌'
    return latestCorrection.value?.status === '待審核' ? '補卡審核中' : '今日流程已完成'
  })

  watch(
    pointMethods,
    (methods) => {
      if (!methods.includes(clock.method)) clock.method = methods[0] || 'GPS 定位'
    },
    { immediate: true }
  )

  const currentTime = () =>
    new Date().toLocaleTimeString('zh-TW', {
      timeZone: 'Asia/Taipei',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    })

  function clockAction(action: '上班' | '下班') {
    try {
      recordEmployeeClock(
        store.state,
        {
          employeeId,
          date: workDate.value,
          time: currentTime(),
          action,
          clockPointId: clock.pointId,
          method: clock.method,
          passed: !clock.outsideWindow
        },
        new Date().toISOString()
      )
      ElMessage.success(
        clock.outsideWindow
          ? `${action}打卡已記錄；請提出補卡申請說明原因。`
          : `${action}打卡成功，原始打卡事件已保留。`
      )
    } catch (error) {
      ElMessage.error((error as Error).message)
    }
  }

  function sendCorrection() {
    try {
      submitClockCorrection(
        store.state,
        {
          employeeId,
          date: workDate.value,
          reason: correction.reason,
          action: correction.action,
          requestedTime: correction.time,
          attachments: correction.attachment ? [correction.attachment] : []
        },
        new Date().toISOString()
      )
      correction.reason = ''
      correctionOpen.value = false
      ElMessage.success('補卡申請已送出，等待後台審核。')
    } catch (error) {
      ElMessage.error((error as Error).message)
    }
  }

  function sendLog() {
    if (!log.completed.trim()) return ElMessage.warning('請填寫已完成工作')
    logSubmissionState.value = '處理中'
    if (simulateLogFailure.value) {
      logSubmissionState.value = '提交失敗'
      return ElMessage.error('模擬提交失敗：草稿內容已保留，可取消模擬後重試。')
    }
    try {
      submitStructuredWorkLog(
        store.state,
        {
          employeeId,
          date: workDate.value,
          completed: log.completed,
          issues: log.issue,
          nextStep: log.nextStep,
          attachments: log.attachment.trim() ? [log.attachment.trim()] : [],
          actor: employeeId
        },
        new Date().toISOString()
      )
      logSubmissionState.value = '已提交'
      ElMessage.success('工作日誌已送出，主管可於後台查看。')
    } catch (error) {
      logSubmissionState.value = '提交失敗'
      ElMessage.error((error as Error).message)
    }
  }
</script>

<template>
  <BackendAttendance v-if="backendCoreEnabled && portalRoute.query.mode !== 'demo'" />
  <main v-else class="employee-page">
    <header class="portal-header">
      <div class="brand"><span class="brand-mark">H</span><span>和光工作台</span></div>
      <div class="header-actions">
        <span>員工前台 · 演示身分 {{ employeeId }}</span>
      </div>
    </header>

    <section class="portal-content">
      <div class="welcome-row">
        <div>
          <p class="eyebrow">今日出勤</p>
          <h1>{{ employee?.name }}，{{ status }}</h1>
          <p>{{ today }} · {{ employee?.dept }} · {{ employee?.title }}</p>
        </div>
        <el-tag
          :type="todayRecord?.clockIn && !todayRecord.clockOut ? 'success' : 'info'"
          effect="light"
        >
          {{ todayRecord?.clockIn && !todayRecord.clockOut ? '目前值班中' : '今日出勤' }}
        </el-tag>
      </div>

      <el-alert
        title="此頁為原型的個人前台：只呈現本人打卡與日誌；GPS／Wi-Fi 驗證為可操作模擬，不會讀取裝置資料。"
        type="info"
        :closable="false"
      />
      <el-alert
        v-if="accessIssue"
        :title="accessIssue"
        type="warning"
        :closable="false"
        class="mt-3"
      />

      <ElCard class="flow-card" aria-label="今日打卡流程">
        <div class="flow-heading">
          <div
            ><h2>上下班流程</h2
            ><p>先上班打卡；如不在允許範圍內可送補卡；下班後提交今日工作日誌。</p></div
          >
          <span class="flow-date"
            >工作日 {{ workDate }}<template v-if="workDate !== today"> · 跨日續班</template></span
          >
        </div>

        <div class="clock-test-row">
          <el-select v-model="clock.pointId" aria-label="打卡點">
            <el-option
              v-for="item in activePoints"
              :key="item.id"
              :label="item.name"
              :value="item.id"
            />
          </el-select>
          <el-select v-model="clock.method" aria-label="驗證方式">
            <el-option
              v-for="method in pointMethods"
              :key="method"
              :label="method"
              :value="method"
            />
          </el-select>
          <el-checkbox v-model="clock.outsideWindow">模擬超出允許打卡範圍</el-checkbox>
        </div>

        <div class="flow-grid">
          <article :class="['flow-step', { complete: todayRecord?.clockIn }]">
            <div class="step-badge">1</div>
            <div class="step-copy">
              <span class="step-label">上班</span>
              <h3>{{
                todayRecord?.clockIn ? `${todayRecord.clockIn} 已完成上班打卡` : '開始今天的工作'
              }}</h3>
              <p v-if="display"
                >{{ display.pointName }} · {{ display.method }} · {{ display.validation }}</p
              >
              <p v-else>選擇已設定的打卡點與驗證方式後，完成上班打卡。</p>
            </div>
            <el-button
              type="primary"
              :disabled="Boolean(todayRecord?.clockIn)"
              @click="clockAction('上班')"
            >
              上班打卡
            </el-button>
          </article>

          <article v-if="todayRecord?.exception && !todayRecord.request" class="correction-card">
            <div
              ><b>未在允許時間或範圍內</b
              ><p>{{ todayRecord.exception }}。請說明後送出補卡，後台會保留原始打卡並審核。</p></div
            >
            <el-button type="warning" @click="correctionOpen = true">申請補卡</el-button>
          </article>

          <article :class="['flow-step', { complete: todayRecord?.clockOut }]">
            <div class="step-badge">2</div>
            <div class="step-copy">
              <span class="step-label">下班</span>
              <h3>{{
                todayRecord?.clockOut ? `${todayRecord.clockOut} 已完成下班打卡` : '結束今天的工作'
              }}</h3>
              <p>下班打卡後，才會開啟今日的工作日誌。</p>
            </div>
            <el-button
              type="primary"
              plain
              :disabled="!todayRecord?.clockIn || Boolean(todayRecord?.clockOut)"
              @click="clockAction('下班')"
            >
              下班打卡
            </el-button>
          </article>
        </div>
      </ElCard>

      <ElCard class="log-card">
        <div class="flow-heading">
          <div
            ><h2>今日工作日誌</h2><p>日誌會由直屬主管在後台檢視，並與今天的下班打卡關聯。</p></div
          >
          <el-tag :type="hasSubmittedLog ? 'success' : workLogRequired ? 'warning' : 'info'">
            {{ hasSubmittedLog ? '已提交' : workLogRequired ? '需提交' : '本班別不需提交' }}
          </el-tag>
        </div>
        <template v-if="hasSubmittedLog"
          ><el-result
            icon="success"
            title="今日工作日誌已提交"
            sub-title="如需修正，請聯絡人資依修改流程處理。"
        /></template>
        <template v-else>
          <el-alert
            v-if="!canWriteLog"
            :title="
              workLogRequired
                ? '請先完成下班打卡，才可提交工作日誌。'
                : '目前值班規則未要求上傳工作日誌。'
            "
            :type="workLogRequired ? 'warning' : 'info'"
            :closable="false"
          />
          <el-form class="log-form" label-position="top" :disabled="!canWriteLog">
            <el-form-item label="已完成工作（必填）"
              ><el-input
                v-model="log.completed"
                type="textarea"
                :rows="3"
                placeholder="例如：完成客戶案件整理與交接"
            /></el-form-item>
            <el-form-item label="遇到的問題"
              ><el-input v-model="log.issue" type="textarea" :rows="2" placeholder="若無，請留空"
            /></el-form-item>
            <el-form-item label="下一步"
              ><el-input
                v-model="log.nextStep"
                type="textarea"
                :rows="2"
                placeholder="例如：明日跟進客戶回覆"
            /></el-form-item>
            <el-form-item label="附件"
              ><el-input v-model="log.attachment" placeholder="原型示範：填入附件名稱或連結"
            /></el-form-item>
            <el-checkbox v-model="simulateLogFailure">模擬上傳失敗並保留草稿</el-checkbox>
            <el-alert
              v-if="logSubmissionState !== '草稿'"
              :title="`提交狀態：${logSubmissionState}`"
              :type="
                logSubmissionState === '已提交'
                  ? 'success'
                  : logSubmissionState === '提交失敗'
                    ? 'error'
                    : 'info'
              "
              :closable="false"
              class="mb-3"
            />
            <el-button
              type="primary"
              :loading="logSubmissionState === '處理中'"
              :disabled="!canWriteLog"
              @click="sendLog"
              >{{ logSubmissionState === '提交失敗' ? '重試提交' : '提交工作日誌' }}</el-button
            >
          </el-form>
        </template>
      </ElCard>

      <ElCard v-if="display" class="record-card">
        <h2>今日記錄</h2>
        <dl
          ><div
            ><dt>原始打卡</dt><dd>{{ display.clockIn }}／{{ display.clockOut }}</dd></div
          ><div
            ><dt>異常狀態</dt><dd>{{ display.exception }}</dd></div
          ><div
            ><dt>補卡狀態</dt
            ><dd>{{
              latestCorrection
                ? `${latestCorrection.action} ${latestCorrection.requestedTime} · ${latestCorrection.status}${latestCorrection.opinion ? ` · ${latestCorrection.opinion}` : ''}`
                : '未申請'
            }}</dd></div
          ></dl
        >
      </ElCard>
    </section>

    <el-dialog v-model="correctionOpen" title="申請補打卡" width="480px">
      <p class="dialog-help"
        >可處理完全漏卡。原始事件不會被覆寫；本月已用 {{ usage.used }}／{{ usage.limit }} 次，尚可
        {{ usage.remaining }} 次。</p
      >
      <div class="clock-test-row">
        <el-select v-model="correction.action" aria-label="補卡卡別"
          ><el-option label="上班卡" value="上班" /><el-option label="下班卡" value="下班"
        /></el-select>
        <el-input v-model="correction.time" type="time" aria-label="申請時間" />
      </div>
      <el-input
        v-model="correction.reason"
        type="textarea"
        :rows="4"
        placeholder="例如：臨時網路異常，已向主管回報"
      />
      <el-input v-model="correction.attachment" class="mt-3" placeholder="附件名稱或連結（選填）" />
      <template #footer
        ><el-button @click="correctionOpen = false">取消</el-button
        ><el-button type="primary" @click="sendCorrection">送出申請</el-button></template
      >
    </el-dialog>
  </main>
</template>

<style lang="scss" scoped>
  .employee-page {
    min-height: 100vh;
    background: #f6f8fc;
    color: #182230;
  }
  :deep(.el-input__wrapper),
  :deep(.el-select__wrapper),
  :deep(.el-textarea__inner) {
    background: #fff;
    color: #182230;
  }
  :deep(.el-input__inner),
  :deep(.el-select__selected-item),
  :deep(.el-select__placeholder),
  :deep(.el-checkbox__label) {
    color: #182230;
  }
  .portal-header {
    height: 64px;
    padding: 0 clamp(22px, 5vw, 72px);
    background: #fff;
    border-bottom: 1px solid #e8edf5;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .brand,
  .header-actions,
  .welcome-row,
  .flow-heading,
  .flow-step,
  .correction-card {
    display: flex;
    align-items: center;
  }
  .brand {
    gap: 10px;
    font-weight: 650;
    color: #1c2940;
  }
  .brand-mark {
    width: 27px;
    height: 27px;
    border-radius: 8px;
    display: grid;
    place-items: center;
    color: #fff;
    background: #3867f0;
  }
  .header-actions {
    gap: 16px;
    color: #687387;
    font-size: 14px;
  }
  .portal-content {
    max-width: 1040px;
    margin: 0 auto;
    padding: 46px 28px 72px;
  }
  .welcome-row {
    justify-content: space-between;
    gap: 22px;
    margin-bottom: 27px;
  }
  .eyebrow {
    margin: 0 0 9px;
    color: #5878d9;
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.09em;
  }
  h1 {
    margin: 0;
    font-size: clamp(25px, 4vw, 34px);
  }
  h2 {
    margin: 0;
    font-size: 19px;
  }
  h3 {
    margin: 6px 0;
    font-size: 16px;
  }
  p {
    color: #667085;
    line-height: 1.65;
  }
  .flow-card,
  .log-card,
  .record-card {
    margin-top: 22px;
    border: 1px solid #e5eaf3;
    border-radius: 16px;
    background: #fff;
    color: #182230;
    box-shadow: 0 5px 22px rgba(42, 61, 89, 0.045);
  }
  .flow-card,
  .log-card,
  .record-card {
    :deep(.el-card__body) {
      padding: 30px;
    }
  }
  .flow-heading {
    justify-content: space-between;
    gap: 20px;
  }
  .flow-heading p {
    margin: 6px 0 0;
    font-size: 13px;
  }
  .flow-date {
    color: #667085;
    font-size: 13px;
  }
  .clock-test-row {
    display: grid;
    grid-template-columns: 1fr 1fr auto;
    gap: 12px;
    align-items: center;
    margin: 28px 0 8px;
    padding: 15px;
    border-radius: 10px;
    background: #f8faff;
  }
  .flow-grid {
    display: grid;
    gap: 14px;
    margin-top: 14px;
  }
  .flow-step,
  .correction-card {
    gap: 18px;
    padding: 23px;
    border: 1px solid #e5eaf3;
    border-radius: 12px;
  }
  .flow-step.complete {
    border-color: #bfdfcd;
    background: #f5fbf7;
  }
  .step-badge {
    width: 32px;
    height: 32px;
    flex: 0 0 32px;
    display: grid;
    place-items: center;
    border-radius: 50%;
    color: #3867f0;
    background: #eaf0ff;
    font-weight: 700;
  }
  .complete .step-badge {
    color: #198754;
    background: #e2f5e9;
  }
  .step-copy {
    flex: 1;
  }
  .step-copy p {
    margin: 0;
    font-size: 13px;
  }
  .step-label {
    color: #667085;
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.05em;
  }
  .correction-card {
    justify-content: space-between;
    border-color: #f2d099;
    background: #fffbf1;
  }
  .correction-card div {
    flex: 1;
  }
  .correction-card p {
    margin: 5px 0 0;
    font-size: 13px;
  }
  .log-form {
    margin-top: 22px;
  }
  .record-card dl {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 14px;
    margin: 20px 0 0;
  }
  .record-card dl div {
    padding: 16px;
    background: #f8faff;
    border-radius: 10px;
  }
  dt {
    color: #667085;
    font-size: 12px;
  }
  dd {
    margin: 7px 0 0;
    font-weight: 600;
    font-size: 14px;
  }
  .dialog-help {
    margin-top: 0;
    font-size: 13px;
  }
  @media (max-width: 700px) {
    .portal-content {
      padding: 28px 16px 48px;
    }
    .portal-header {
      padding: 0 16px;
    }
    .header-actions span {
      display: none;
    }
    .welcome-row,
    .flow-heading,
    .correction-card {
      align-items: flex-start;
      flex-direction: column;
    }
    .clock-test-row,
    .record-card dl {
      grid-template-columns: 1fr;
    }
    .flow-card,
    .log-card,
    .record-card {
      :deep(.el-card__body) {
        padding: 21px;
      }
    }
    .flow-step {
      align-items: flex-start;
      flex-wrap: wrap;
    }
    .flow-step .el-button {
      width: 100%;
    }
  }
</style>
