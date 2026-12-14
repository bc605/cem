<script setup lang="ts">
  import { categories, bonusNames, newLeave, type Leave } from '@/api/hr/attendance-settings'
  const props = defineProps<{ lockedCategory?: boolean; draft: Leave }>()
  const emit = defineEmits<{ suggestName: [name: string] }>()
  function useTemplate(value: Leave['category']) {
    Object.assign(props.draft, newLeave(value))
    emit('suggestName', categories[value])
  }
  function addBand() {
    const rows = props.draft.bands
    rows.splice(rows.length - 1, 0, {
      upTo: (rows.at(-2)?.upTo ?? 0) + 1,
      paid: rows.at(-1)?.paid ?? 100
    })
  }
</script>
<template>
  <div class="fields"
    ><el-form-item label="假別範本"
      ><el-select :disabled="lockedCategory" :model-value="draft.category" @change="useTemplate"
        ><el-option
          v-for="(name, key) in categories"
          :label="name"
          :value="key"
          :key="key" /></el-select
    ></el-form-item>
    <el-form-item label="申請單位"
      ><el-radio-group v-model="draft.unit"
        ><el-radio-button value="hour">小時</el-radio-button
        ><el-radio-button value="day">整日</el-radio-button></el-radio-group
      ></el-form-item
    >
    <el-form-item v-if="draft.category !== 'annual'" label="額度週期"
      ><el-select v-model="draft.quotaPeriod"
        ><el-option label="每年" value="year" /><el-option label="每月" value="month" /><el-option
          label="依事件覆核"
          value="event" /></el-select
    ></el-form-item>
    <el-form-item v-if="draft.category !== 'annual'" label="額度（天，空白代表另行核定）"
      ><el-input-number
        v-model="draft.limitDays"
        :min="0.125"
        :controls="false"
        :value-on-clear="null"
    /></el-form-item>
    <el-form-item v-if="draft.category === 'annual'" label="額度來源">員工主檔指派的特休規則</el-form-item
    ><el-form-item label="申請附件"
      ><el-checkbox v-model="draft.requiresProof" :disabled="draft.category === 'menstrual'"
        >須提供證明與補件</el-checkbox
      ></el-form-item
    >
  </div>
  <div class="band-heading"><h3>薪資與全勤</h3></div
  ><div class="fields">
    <el-form-item label="全勤獎金"
      ><el-select v-model="draft.bonus"
        ><el-option
          v-for="(name, key) in bonusNames"
          :label="name"
          :value="key"
          :key="key" /></el-select
    ></el-form-item>
    <el-form-item v-if="draft.bonus === 'proportional'" label="每月保留全勤的病假天數"
      ><el-input-number
        v-model="draft.bonusGraceDays"
        :min="0"
        :max="31"
        :controls="false" /></el-form-item
  ></div>
  <div class="band-heading"
    ><h3>給薪條件</h3><el-button @click="addBand">＋ 新增條件</el-button></div
  >
  <ArtTable height="auto" :data="draft.bands"
    ><el-table-column label="累計天數上限" min-width="145"
      ><template #default="{ row, $index }"
        ><el-input-number
          v-if="$index < draft.bands.length - 1"
          v-model="row.upTo"
          :min="0.125"
          :controls="false"
        /><span v-else>剩餘天數</span></template
      ></el-table-column
    >
    <el-table-column label="給薪比例（%）" min-width="150"
      ><template #default="{ row }"
        ><el-input-number v-model="row.paid" :min="0" :max="100" :controls="false" /></template
    ></el-table-column>
    <el-table-column label="操作" width="74"
      ><template #default="{ $index }"
        ><el-button
          v-if="$index < draft.bands.length - 1"
          link
          type="danger"
          @click="draft.bands.splice($index, 1)"
          >刪除</el-button
        ></template
      ></el-table-column
    ></ArtTable
  >
</template>
<style scoped>
  .fields {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
    gap: 0 14px;
  }
  .band-heading {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin: 10px 0;
  }
  .el-input-number {
    width: 100%;
  }
</style>
