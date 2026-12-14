<script setup lang="ts">
  import HrAccessBoundary from '../modules/hr-access-boundary.vue'
  import HrPageHeader from '../modules/hr-page-header.vue'
  import { useHrWorkspace } from '../composables/useHrWorkspace'

  defineOptions({ name: 'HrAttendance' })
  import { ElMessage, ElMessageBox } from 'element-plus'
  const { s, view, pending, person, run, approve, closeAttendance } = useHrWorkspace()
  async function closeMonth() {
    try {
      await ElMessageBox.confirm(
        '月結後本期應出勤日與核定結果將鎖定，薪資結算會引用此快照。是否繼續？',
        '確認出勤月結',
        { type: 'warning', confirmButtonText: '確認月結', cancelButtonText: '取消' }
      )
      closeAttendance()
      ElMessage.success('出勤月結完成')
    } catch (error) {
      if (error instanceof Error) ElMessage.error(error.message)
    }
  }
</script>
<template>
  <div class="hr-page">
    <HrPageHeader :title="view"></HrPageHeader>
    <HrAccessBoundary>
      <ElCard class="panel"
        ><div class="panel-title"
          ><div><h2>補卡申請</h2><p>原始事件與核定結果分開保存</p></div
          ><el-tag :type="s.closed ? 'success' : 'warning'">{{
            s.closed ? '出勤已月結' : '出勤未月結'
          }}</el-tag></div
        ><el-alert
          :title="
            pending
              ? `尚有 ${pending} 筆未解異常，月結將被阻擋。`
              : '所有異常已核定，可以進行出勤月結。'
          "
          :type="pending ? 'warning' : 'success'"
          :closable="false"
        /><ArtTable height="auto" :show-table-header="false" :data="s.attendance"
          ><el-table-column label="人員" width="100"
            ><template #default="{ row }">{{ person(row.employee) }}</template></el-table-column
          ><el-table-column prop="date" label="工作日" width="120" /><el-table-column
            prop="raw"
            label="原始打卡（唯讀）"
            min-width="200"
          /><el-table-column prop="request" label="補卡申請" min-width="210" /><el-table-column
            label="核定結果"
            min-width="160"
            ><template #default="{ row }">{{
              row.decision || '尚待核定'
            }}</template></el-table-column
          ><el-table-column label="操作" width="115"
            ><template #default="{ row }"
              ><el-button
                v-if="row.status === '待審核'"
                type="primary"
                link
                @click="
                  run(() => approve(s, row.id), '已核准 ' + person(row.employee) + ' 的補卡申請')
                "
                >核准補卡</el-button
              ><el-tag v-else type="success">已核准</el-tag></template
            ></el-table-column
          ></ArtTable
        ><div class="panel-actions"
          ><el-button type="primary" :disabled="s.closed" @click="closeMonth"
            >完成出勤月結</el-button
          ></div
        ></ElCard
      >
    </HrAccessBoundary>
  </div>
</template>
<style lang="scss" scoped>
  @use '../style';
</style>
