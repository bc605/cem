<script setup lang="ts">
  import { computed, reactive, ref } from 'vue'
  import { useRoute } from 'vue-router'
  import { ElMessage } from 'element-plus'
  import HrPageHeader from '../modules/hr-page-header.vue'
  import { useHrStore } from '@/store/modules/hr'
  import {
    can,
    hrRoles,
    isLocalPrototypeDevelopment,
    type HrPermission
  } from '@/api/hr/permissions'
  import {
    createLeaveApplication,
    reviewLeaveApplication,
    type LeaveApplication,
    type LeaveLedgerEntry
  } from '@/api/hr/leave'

  const route = useRoute()
  const store = useHrStore()
  const title = computed(() => String(route.meta.title))
  const isLeave = computed(() => route.name === 'HrLeave')
  const leaveDraft = reactive({
    employee: 'A0012',
    leaveType: '特別休假',
    from: '2026-09-15',
    to: '2026-09-15',
    hours: 8,
    reason: ''
  })
  const leaveApplications = ref<LeaveApplication[]>([
    {
      id: 'L-202609-001',
      employee: 'A0012 王小明',
      leaveType: '特別休假',
      from: '2026-09-10',
      to: '2026-09-10',
      hours: 8,
      reason: '家庭行程',
      status: '待審核'
    }
  ])
  const quotaLedger = ref<LeaveLedgerEntry[]>([
    {
      at: '2026-09-01',
      employee: 'A0012 王小明',
      leaveType: '特別休假',
      change: 56,
      note: '期初額度'
    }
  ])
  const permissionColumns: { key: HrPermission; label: string }[] = [
    { key: 'accounts', label: '員工帳號' },
    { key: 'people', label: '人事資料' },
    { key: 'attendance', label: '出勤作業' },
    { key: 'settings', label: '共用設定' },
    { key: 'payroll', label: '薪資資料' },
    { key: 'audit', label: '系統與稽核' },
    { key: 'export', label: '資料匯出' },
    { key: 'reset', label: '重設資料' }
  ]
  const permissionRows = computed(() =>
    hrRoles.map((role) => ({
      ...role,
      permissions: Object.fromEntries(
        permissionColumns.map(({ key }) => [key, can(role.value, key)])
      ) as Record<HrPermission, boolean>
    }))
  )
  const leaveRules = computed(() =>
    store.state.settings.filter((setting) => setting.kind === '假別規則')
  )

  function submitLeave() {
    try {
      const person = store.state.employees.find((employee) => employee.id === leaveDraft.employee)
      createLeaveApplication(leaveApplications.value, {
        employee: person ? `${person.id} ${person.name}` : leaveDraft.employee,
        leaveType: leaveDraft.leaveType,
        from: leaveDraft.from,
        to: leaveDraft.to,
        hours: leaveDraft.hours,
        reason: leaveDraft.reason
      })
      store.addLog(`送出${leaveDraft.employee}請假申請`)
      leaveDraft.reason = ''
      ElMessage.success('已送出申請，狀態為待審核')
    } catch (error) {
      ElMessage.warning((error as Error).message)
    }
  }

  function reviewLeave(application: LeaveApplication, approved: boolean) {
    try {
      reviewLeaveApplication(application, quotaLedger.value, approved)
      store.addLog(`${approved ? '核准' : '退回'}請假申請 ${application.id}`)
      ElMessage.success(approved ? '已核准並寫入額度流水' : '已退回申請')
    } catch (error) {
      ElMessage.warning((error as Error).message)
    }
  }
</script>

<template>
  <div class="hr-page">
    <HrPageHeader
      :title="title"
      :description="
        isLeave
          ? '建立請假申請、完成審核，並檢查額度異動流水。'
          : '檢視各角色的頁面與資料權限，以及最近操作紀錄。'
      "
    />

    <template v-if="isLeave">
      <ElCard class="panel mb-5">
        <h2 class="section-title">假別規則</h2>
        <ArtTable
          height="auto"
          :show-table-header="false"
          :data="leaveRules"
          empty-text="尚未建立假別規則，請先至出勤基礎設定新增"
        >
          <el-table-column prop="name" label="假別" />
          <el-table-column prop="detail" label="規則摘要" min-width="220" />
          <el-table-column label="適用期間" min-width="190">
            <template #default="{ row }">{{ row.from }} → {{ row.to || '無期限' }}</template>
          </el-table-column>
        </ArtTable>
      </ElCard>

      <ElCard class="panel mb-5">
        <h2 class="section-title">新增請假申請</h2>
        <el-form label-position="top" class="leave-form">
          <el-form-item label="員工">
            <el-select v-model="leaveDraft.employee" placeholder="請選擇員工">
              <el-option
                v-for="employee in store.state.employees"
                :key="employee.id"
                :label="`${employee.id} ${employee.name}`"
                :value="employee.id"
              />
            </el-select>
          </el-form-item>
          <el-form-item label="假別">
            <el-select v-model="leaveDraft.leaveType" placeholder="請選擇假別">
              <el-option
                v-for="rule in leaveRules"
                :key="rule.id"
                :label="rule.name"
                :value="rule.name"
              />
              <el-option v-if="!leaveRules.length" label="特別休假" value="特別休假" />
            </el-select>
          </el-form-item>
          <el-form-item label="開始日"
            ><el-date-picker
              v-model="leaveDraft.from"
              type="date"
              format="YYYY/MM/DD"
              value-format="YYYY-MM-DD"
              style="width: 100%"
          /></el-form-item>
          <el-form-item label="結束日"
            ><el-date-picker
              v-model="leaveDraft.to"
              type="date"
              format="YYYY/MM/DD"
              value-format="YYYY-MM-DD"
              style="width: 100%"
          /></el-form-item>
          <el-form-item label="時數">
            <el-input-number v-model="leaveDraft.hours" :min="1" :max="80" />
          </el-form-item>
          <el-form-item label="請假原因">
            <el-input v-model="leaveDraft.reason" placeholder="請輸入原因" />
          </el-form-item>
          <el-button type="primary" @click="submitLeave">送出申請</el-button>
        </el-form>
      </ElCard>

      <ElCard class="panel mb-5">
        <h2 class="section-title">申請與審核狀態</h2>
        <ArtTable height="auto" :show-table-header="false" :data="leaveApplications">
          <el-table-column prop="id" label="申請編號" min-width="150" />
          <el-table-column prop="employee" label="員工" min-width="150" />
          <el-table-column prop="leaveType" label="假別" />
          <el-table-column label="期間" min-width="200">
            <template #default="{ row }">{{ row.from }} → {{ row.to }}</template>
          </el-table-column>
          <el-table-column prop="hours" label="時數" width="80" />
          <el-table-column prop="status" label="狀態" width="100" />
          <el-table-column label="審核" width="150">
            <template #default="{ row }">
              <template v-if="row.status === '待審核'">
                <el-button link type="primary" @click="reviewLeave(row, true)">核准</el-button>
                <el-button link type="danger" @click="reviewLeave(row, false)">退回</el-button>
              </template>
              <span v-else>已完成</span>
            </template>
          </el-table-column>
        </ArtTable>
      </ElCard>

      <ElCard class="panel">
        <h2 class="section-title">額度流水</h2>
        <ArtTable height="auto" :show-table-header="false" :data="quotaLedger">
          <el-table-column prop="at" label="日期" />
          <el-table-column prop="employee" label="員工" />
          <el-table-column prop="leaveType" label="假別" />
          <el-table-column label="異動時數">
            <template #default="{ row }">{{ row.change > 0 ? '+' : '' }}{{ row.change }}</template>
          </el-table-column>
          <el-table-column prop="note" label="來源" />
        </ArtTable>
      </ElCard>
    </template>

    <template v-else>
      <ElCard class="panel mb-5">
        <h2 class="section-title">{{
          isLocalPrototypeDevelopment ? '本機演示權限' : '角色權限'
        }}</h2>
        <el-alert
          v-if="isLocalPrototypeDevelopment"
          title="下表顯示本機演示權限：系統管理員暫時開放全部原型操作。正式環境仍依原有分權規則，不套用此例外。"
          type="warning"
          :closable="false"
          class="mb-4"
        />
        <ArtTable height="auto" :show-table-header="false" :data="permissionRows">
          <el-table-column prop="label" label="角色" fixed min-width="130" />
          <el-table-column
            v-for="column in permissionColumns"
            :key="column.key"
            :label="column.label"
            width="110"
            align="center"
          >
            <template #default="{ row }">
              <el-tag :type="row.permissions[column.key] ? 'success' : 'info'">
                {{ row.permissions[column.key] ? '可使用' : '未授權' }}
              </el-tag>
            </template>
          </el-table-column>
        </ArtTable>
      </ElCard>
      <ElCard class="panel">
        <h2 class="section-title">最近操作紀錄</h2>
        <ArtTable
          height="auto"
          :show-table-header="false"
          :data="store.state.logs"
          empty-text="目前沒有操作紀錄"
        >
          <el-table-column prop="at" label="時間" min-width="180" />
          <el-table-column prop="action" label="操作內容" min-width="260" />
        </ArtTable>
      </ElCard>
    </template>
  </div>
</template>

<style lang="scss" scoped>
  @use '../style';

  .section-title {
    margin-bottom: 16px;
    font-size: 18px;
    font-weight: 600;
  }

  .leave-form {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0 16px;
  }

  .leave-form .el-button {
    width: fit-content;
    align-self: end;
    margin-bottom: 18px;
  }

  @media (max-width: 900px) {
    .leave-form {
      grid-template-columns: 1fr;
    }
  }
</style>
