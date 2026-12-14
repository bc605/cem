<script setup lang="ts">
  import { ref } from 'vue'
  import type { SheetSection } from '@/api/hr/payroll'
  const props = defineProps<{
    sections: SheetSection[]
    cells: Record<string, string | number>
    intervals: {from:string; to:string; insurance:string}[]
    locked: boolean
  }>()
  const showSource = ref(false)
  const edits = defineModel<Record<string, string | number>>({ required: true })
  function value(k: string) {
    return edits.value[k] ?? props.cells[k] ?? ''
  }
  function set(k: string, v: string | number | undefined | null) {
    const copy = { ...edits.value }
    if (v === undefined || v === null) delete copy[k]
    else copy[k] = v
    edits.value = copy
  }
</script>
<template>
  <div class="worksheet"
    ><div class="field-tools"><el-checkbox v-model="showSource">顯示欄位來源與算法</el-checkbox></div>
    <section v-for="g in sections" :key="g.name">
      <h4>{{ g.name }}</h4
      ><div class="fields"
        ><div
          v-for="c in g.columns"
          :key="c.key"
          class="field"
          :class="{ adjusted: Object.hasOwn(edits, c.key) }"
        >
          <div class="label"
            ><label :for="'salary-cell-' + c.key"
              ><small>{{ c.key }}</small> {{ c.label }}</label
            ><el-button link type="primary" size="small"
              v-if="!locked && Object.hasOwn(edits, c.key)"
              @click="set(c.key, undefined)"
              >恢復試算</el-button
            ></div
          >
          <span v-if="locked">{{
            value(c.key) === '' ? '—' : value(c.key).toLocaleString('zh-TW')
          }}</span>
          <el-input-number
            v-else-if="c.kind === 'number'"
            :id="'salary-cell-' + c.key"
            :model-value="Number(value(c.key))"
            :controls="false"
            @update:model-value="(v) => set(c.key, v)"
          />
          <el-date-picker
            v-else-if="c.kind === 'date'"
            :id="'salary-cell-' + c.key"
            type="date"
            value-format="YYYY-MM-DD"
            :model-value="String(value(c.key))"
            @update:model-value="(v) => set(c.key, v ?? '')"
          />
          <el-input
            v-else
            :id="'salary-cell-' + c.key"
            :model-value="String(value(c.key))"
            @update:model-value="(v) => set(c.key, v)"
          /><small v-if="showSource" class="source">{{c.source}}<template v-if="c.key==='AC' || c.key==='AD' || c.key==='AE'"><span v-for="i in intervals" :key="i.from" class="basis">{{i.from}} – {{i.to}} · {{i.insurance}}</span></template></small> </div></div></section
  ></div>
</template>
<style scoped>
  .worksheet section {
    margin: 0 0 18px;
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 7px;
    overflow: hidden;
  }
  .worksheet h4 {
    background: var(--el-fill-color-light);
    margin: 0;
    padding: 10px 14px;
  }
  .fields {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr));
    gap: 14px;
    padding: 14px;
  }
  .label {
    display: flex;
    gap: 4px;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 5px;
  }
  .source { display:block; margin-top:5px; color:var(--el-text-color-secondary); line-height:1.5; }
  .label label { white-space: nowrap; }
  .fields { grid-template-columns: repeat(auto-fit,minmax(min(100%,230px),1fr)); }
  .field-tools { display:flex;align-items:center;justify-content:flex-end;gap:12px;margin-bottom:8px;flex-wrap:wrap; }
  .basis { display:block; margin-top:3px; }
  .label small {
    font-size: 10px;
    color: var(--el-text-color-secondary);
  }
  .field :deep(.el-input-number),
  .field :deep(.el-date-editor) {
    width: 100%;
  }
  .adjusted label {
    color: var(--el-color-primary);
  }
</style>
