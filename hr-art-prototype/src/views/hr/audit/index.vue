<script setup lang="ts">
  import HrPagedList from "../modules/hr-paged-list.vue"
  import HrAccessBoundary from '../modules/hr-access-boundary.vue'
  import HrPageHeader from '../modules/hr-page-header.vue'
  import { useHrWorkspace } from '../composables/useHrWorkspace'

  defineOptions({ name: 'HrAudit' })
  const { s, view, name, reset, exportData, canExport, canReset } = useHrWorkspace()
</script>
<template>
  <div class="hr-page">
    <HrPageHeader :title="view"
      ><el-button v-if="canExport" @click="exportData">匯出資料</el-button></HrPageHeader
    >
    <HrAccessBoundary>
      <div
        ><ElCard class="panel"
          ><div class="panel-title"
            ><div
              ><h2>功能範圍與未決事項</h2><p>供規格核對；尚未完成的規則不會標示為通過。</p></div
            ></div
          ><el-descriptions :column="1" border
            ><el-descriptions-item label="已實作"
              >共用設定版本與有效期間、工作制度獨立欄位、指定日期解析、逐人套用歷史、角色權限、補卡、月結、班表、薪資快照。</el-descriptions-item
            ><el-descriptions-item label="可逆假設"
              >跨日歸上班日；同人同日限一班；月結一律阻擋異常。</el-descriptions-item
            ><el-descriptions-item label="待確認"
              >跨日與休息間隔、班次名額、假勤計算／法規版本、異常結算授權、薪資更正批次。</el-descriptions-item
            ><el-descriptions-item label="尚未實作"
              >員工前台、假勤流水與審核、匯入、組織版本、進階報表、日報與薪資單。</el-descriptions-item
            ></el-descriptions
          ><div class="panel-actions"
            ><el-button v-if="canReset" type="danger" plain @click="reset"
              >重設工作區資料</el-button
            ></div
          ></ElCard
        ><ElCard class="panel"
          ><h2>操作紀錄</h2
          ><HrPagedList :rows="s.logs" v-slot="{ pageRows }"><ArtTable height="auto" :show-table-header="false" :data="pageRows" empty-text="尚無操作"
            ><el-table-column prop="at" label="時間" width="210" /><el-table-column
              prop="action"
              label="動作" /></ArtTable
          ></HrPagedList><h2 class="history-title">逐人設定異動歷史</h2
          ><HrPagedList :rows="s.assignments" v-slot="{ pageRows }"><ArtTable
            height="auto"
            :show-table-header="false"
            :data="pageRows"
            empty-text="變更個人設定後可在此核對"
            ><el-table-column prop="employee" label="員編" /><el-table-column label="變更前值班"
              ><template #default="{ row }">{{ name(row.before.shift) }}</template></el-table-column
            ><el-table-column label="變更後值班"
              ><template #default="{ row }">{{ name(row.after.shift) }}</template></el-table-column
            ><el-table-column label="生效日期"
              ><template #default="{ row }">{{ row.after.from }}</template></el-table-column
            ><el-table-column label="工作制度"
              ><template #default="{ row }">{{
                row.after.workMode === 'fixed' ? '固定班' : '排班制'
              }}</template></el-table-column
            ><el-table-column label="失效日"
              ><template #default="{ row }">{{
                row.after.to || '未指定'
              }}</template></el-table-column
            ><el-table-column prop="at" label="保存時間" /></ArtTable></HrPagedList></ElCard
      ></div>
    </HrAccessBoundary>
  </div>
</template>
<style lang="scss" scoped>
  @use '../style';
</style>
