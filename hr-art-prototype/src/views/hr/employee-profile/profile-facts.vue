<script setup lang="ts">
  defineProps<{ rows: { label: string; value?: string | number | null }[] }>()
</script>

<template>
  <dl class="facts">
    <div v-for="row in rows" :key="row.label" class="fact">
      <dt>{{ row.label }}</dt>
      <dd>{{ row.value === '' || row.value == null ? '—' : row.value }}</dd>
    </div>
  </dl>
</template>

<style scoped>
  .facts {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, max(50%, 320px)), 1fr));
    margin: 0;
    border: 1px solid var(--el-border-color-lighter);
  }
  .fact {
    display: grid;
    grid-template-columns: min(48%, 168px) minmax(0, 1fr);
    box-shadow: inset 0 -1px var(--el-border-color-lighter);
    font-size: 14px;
  }
  dt,
  dd {
    padding: 10px 12px;
    overflow-wrap: anywhere;
    line-height: 1.55;
  }
  dt {
    background: var(--el-fill-color-light);
    color: var(--el-text-color-regular);
  }
  dd {
    margin: 0;
  }
</style>
