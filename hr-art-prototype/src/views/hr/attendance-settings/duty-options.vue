<script setup lang="ts">
  import type { Duty } from '@/api/hr/attendance-settings'
  defineProps<{ options: NonNullable<Duty['options']> }>()
  const deductions = [
    { key: 'late', name: '遲到', basis: '依分鐘', unit: '元／分鐘' },
    { key: 'early', name: '早退', basis: '依分鐘', unit: '元／分鐘' },
    { key: 'absent', name: '曠職', basis: '依天數', unit: '元／天' },
    { key: 'missed', name: '缺卡', basis: '依次數', unit: '元／次' }
  ] as const
</script>
<template>
  <h3 class="section-title">扣款規則</h3>
  <div class="option-grid">
    <div v-for="item in deductions" :key="item.key">
      <el-form-item :label="item.name + '規則'">
        <el-select
          :model-value="options.deductions[item.key] !== null"
          @change="(enabled) => (options.deductions[item.key] = enabled ? 0 : null)"
        >
          <el-option label="不扣款" :value="false" /><el-option
            :label="item.basis + '計算'"
            :value="true"
          />
        </el-select>
      </el-form-item>
      <el-form-item
        v-if="options.deductions[item.key] !== null"
        :label="item.name + '（' + item.unit + '）'"
      >
        <el-input-number
          v-model="options.deductions[item.key]"
          :min="0"
          :max="1000000"
          :precision="2"
          :controls="false"
          :value-on-clear="0"
        />
      </el-form-item>
    </div>
  </div>
  <h3 class="section-title">補卡規則</h3>
  <el-form-item label="允許申請補卡"
    ><el-switch v-model="options.correction.enabled"
  /></el-form-item>
  <div v-if="options.correction.enabled" class="option-grid">
    <el-form-item label="可補卡類型"
      ><el-checkbox-group v-model="options.correction.types"
        ><el-checkbox value="in">上班卡</el-checkbox
        ><el-checkbox value="out">下班卡</el-checkbox></el-checkbox-group
      ></el-form-item
    >
    <el-form-item label="工作日後可申請天數"
      ><el-input-number v-model="options.correction.withinDays" :min="0" :max="366"
    /></el-form-item>
    <el-form-item label="每月可補卡次數"
      ><el-input-number v-model="options.correction.monthlyLimit" :min="1" :max="100"
    /></el-form-item>
    <el-form-item label="次月截止日"
      ><el-input-number v-model="options.correction.cutoffDay" :min="1" :max="31"
    /></el-form-item>
  </div>
</template>
<style scoped>
  .option-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
    gap: 0 16px;
  }
  .option-grid .el-input-number {
    width: 100%;
  }
</style>
