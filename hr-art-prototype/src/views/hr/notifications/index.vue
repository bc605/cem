<script setup lang="ts">
  import { computed } from 'vue'
  import HrAccessBoundary from '../modules/hr-access-boundary.vue'
  import HrPageHeader from '../modules/hr-page-header.vue'
  import { useHrWorkspace } from '../composables/useHrWorkspace'
  import { buildPeopleReport } from '@/api/hr/reports'

  defineOptions({ name: 'HrNotifications' })
  const { s, view } = useHrWorkspace()
  const report = computed(() => buildPeopleReport(s))
</script>

<template>
  <div class="hr-page">
    <HrPageHeader :title="view" description="核對人員、帳號、異動與通知的目前狀態。" />
    <HrAccessBoundary>
      <section class="summary-grid mb-5">
        <article class="summary-card"
          ><span>在職人數</span><strong>{{ report.summary.active }}</strong></article
        >
        <article class="summary-card"
          ><span>非在職人數</span><strong>{{ report.summary.inactive }}</strong></article
        >
        <article class="summary-card"
          ><span>啟用帳號</span><strong>{{ report.summary.enabledAccounts }}</strong></article
        >
        <article class="summary-card"
          ><span>待審出勤</span><strong>{{ report.summary.pendingAttendance }}</strong></article
        >
      </section>

      <ElCard class="panel mb-5">
        <h2>各部門人數</h2>
        <p>依目前人員主檔狀態彙整，不含薪資資料。</p>
        <ArtTable
          height="auto"
          :show-table-header="false"
          :data="report.departments"
          empty-text="目前沒有部門人員資料"
        >
          <el-table-column prop="department" label="部門" min-width="180" />
          <el-table-column prop="active" label="在職" />
          <el-table-column prop="inactive" label="非在職" />
          <el-table-column label="合計">
            <template #default="{ row }">{{ row.active + row.inactive }}</template>
          </el-table-column>
        </ArtTable>
      </ElCard>

      <ElCard class="panel mb-5">
        <h2>最近人員異動</h2>
        <ArtTable
          height="auto"
          :show-table-header="false"
          :data="report.recentChanges"
          empty-text="目前沒有人員異動"
        >
          <el-table-column prop="effectiveDate" label="生效日" />
          <el-table-column prop="employee" label="員工" />
          <el-table-column prop="type" label="異動類型" />
          <el-table-column prop="reason" label="原因" min-width="220" />
          <el-table-column prop="actor" label="記錄者" />
        </ArtTable>
      </ElCard>

      <ElCard class="panel">
        <h2>班表發布通知</h2>
        <p>收件人名單與通知內容會在發布當下保存。</p>
        <ArtTable
          height="auto"
          :show-table-header="false"
          :data="s.notices"
          empty-text="發布班表後，通知將顯示於此"
        >
          <el-table-column prop="text" label="內容" />
          <el-table-column label="收件人快照">
            <template #default="{ row }">{{ row.recipients.join('、') }}</template>
          </el-table-column>
          <el-table-column prop="at" label="建立時間" />
        </ArtTable>
      </ElCard>
    </HrAccessBoundary>
  </div>
</template>

<style lang="scss" scoped>
  @use '../style';

  .summary-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 16px;
  }

  .summary-card {
    display: grid;
    gap: 8px;
    padding: 20px;
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 12px;
    background: var(--el-bg-color);
  }

  .summary-card span {
    color: var(--el-text-color-secondary);
  }

  .summary-card strong {
    font-size: 28px;
  }

  @media (max-width: 900px) {
    .summary-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
</style>
