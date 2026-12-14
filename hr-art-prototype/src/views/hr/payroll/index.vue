<script setup lang="ts">
  import { ref } from 'vue'
  import AttendancePreview from './attendance-preview.vue'
  import { backendCoreEnabled } from '@/api/hr/backend-core'
  import HrAccessBoundary from '../modules/hr-access-boundary.vue'
  import HrPageHeader from '../modules/hr-page-header.vue'
  import { useHrWorkspace } from '../composables/useHrWorkspace'

  const showDemoPayroll = ref(!backendCoreEnabled)
  defineOptions({ name: 'HrPayroll' })
  const {
    s,
    view,
    store,
    options,
    name,
    money,
    run,
    total,
    snapshot,
    payrollEmployees,
    salaryDialog,
    salaryDraft,
    editSalary,
    saveSalary,
    canExport,
    exportData
  } = useHrWorkspace()
</script>
<template>
  <div class="hr-page">
    <HrPageHeader :title="view"
      ><el-button v-if="showDemoPayroll && canExport" @click="exportData"
        >匯出薪資資料</el-button
      ></HrPageHeader
    >
    <HrAccessBoundary>
      <AttendancePreview v-if="backendCoreEnabled" />
      <el-button
        v-if="backendCoreEnabled"
        class="mb-4"
        @click="showDemoPayroll = !showDemoPayroll"
        >{{ showDemoPayroll ? '收合舊版演示薪資' : '查看舊版演示薪資' }}</el-button
      >
      <template v-if="showDemoPayroll">
        <ElCard class="panel"
          ><div class="panel-title"
            ><div><h2>本期薪資</h2><p>本薪加上單月調整；結算前請確認稅費、保險與假勤扣款。</p></div
            ><el-tag :type="s.payroll.length ? 'success' : 'warning'">{{
              s.payroll.length ? '已結算快照' : '試算中'
            }}</el-tag></div
          ><el-alert
            title="結算需先完成出勤月結。歷史快照不隨個人薪資修改而變動。"
            type="info"
            :closable="false"
          /><ArtTable
            height="auto"
            :show-table-header="false"
            v-if="!s.payroll.length"
            :data="payrollEmployees"
            ><el-table-column prop="name" label="人員" /><el-table-column label="本薪"
              ><template #default="{ row }">NT$ {{ money(row.salary) }}</template></el-table-column
            ><el-table-column label="本月調整"
              ><template #default="{ row }"
                ><el-input-number
                  :model-value="s.adjustments[row.id]"
                  @change="(value) => store.setAdjustment(row.id, value)"
                  :step="500"
                  :min="-row.salary"
                  :max="100000"
                  :precision="0"
                  aria-label="本月調整" /></template></el-table-column
            ><el-table-column label="試算金額"
              ><template #default="{ row }"
                >NT$ {{ money(row.salary + (s.adjustments[row.id] || 0)) }}</template
              ></el-table-column
            ></ArtTable
          ><template v-else
            ><p class="snapshot-id">{{ s.payroll[0].id }} · {{ s.payroll[0].at }}</p
            ><ArtTable height="auto" :show-table-header="false" :data="s.payroll[0].rows"
              ><el-table-column prop="name" label="人員" /><el-table-column
                prop="base"
                label="本薪快照" /><el-table-column
                prop="adjustment"
                label="調整快照" /><el-table-column
                prop="total"
                label="結算金額" /></ArtTable></template
          ><div class="panel-actions"
            ><strong>合計 NT$ {{ money(s.payroll[0]?.total ?? total) }}</strong
            ><el-button
              type="primary"
              :disabled="!!s.payroll.length"
              @click="run(() => snapshot(), '已建立不可回寫的薪資快照')"
              >確認結算快照</el-button
            ></div
          ></ElCard
        >
        <ElCard class="panel"
          ><div class="panel-title"><h2>個人本薪版本（僅薪資權限）</h2></div
          ><el-alert
            title="僅顯示薪資必要資料，不提供銀行、家庭、健康等完整人事敏感內容。"
            type="info"
            :closable="false"
          /><ArtTable height="auto" :show-table-header="false" :data="payrollEmployees"
            ><el-table-column prop="id" label="員編" /><el-table-column
              prop="name"
              label="姓名"
            /><el-table-column prop="salary" label="目前適用本薪" /><el-table-column label="操作"
              ><template #default="{ row }"
                ><el-button link type="primary" @click="editSalary(row)"
                  >新增本薪版本</el-button
                ></template
              ></el-table-column
            ></ArtTable
          ></ElCard
        ><el-dialog v-model="salaryDialog" title="新增個人本薪版本" width="440px" destroy-on-close
          ><el-form label-position="top"
            ><el-form-item label="薪資項目（逐人套用）"
              ><el-select v-model="salaryDraft.pay"
                ><el-option
                  v-for="x in options('薪資項目')"
                  :key="x.id"
                  :value="x.id"
                  :label="name(x.id)" /></el-select></el-form-item
            ><el-form-item label="本薪"
              ><el-input-number
                v-model="salaryDraft.salary"
                :min="0"
                :max="1000000"
                :precision="0" /></el-form-item
            ><el-form-item label="生效日期"
              ><el-date-picker
                v-model="salaryDraft.from"
                type="date"
                format="YYYY/MM/DD"
                value-format="YYYY-MM-DD"
                style="width: 100%" /></el-form-item></el-form
          ><template #footer
            ><el-button @click="salaryDialog = false">取消</el-button
            ><el-button type="primary" @click="saveSalary">保存本薪版本</el-button></template
          ></el-dialog
        ></template
      ></HrAccessBoundary
    >
  </div>
</template>
<style lang="scss" scoped>
  @use '../style';
</style>
