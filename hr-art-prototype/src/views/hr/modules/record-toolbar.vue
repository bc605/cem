<script setup lang="ts">
  defineProps<{ title: string; embedded?: boolean }>()
</script>
<template>
  <div class="record-toolbar" :class="{ embedded }">
    <h1 v-if="!embedded">{{ title }}</h1>
    <div class="filters"><slot /></div>
    <div class="buttons"><slot name="actions" /></div>
  </div>
</template>
<style scoped>
  .record-toolbar {
    display: grid;
    grid-template-columns: minmax(max-content, 1fr) minmax(0, auto);
    grid-template-areas: 'heading actions' 'filters filters';
    gap: 16px;
    align-items: center;
    margin-bottom: 16px;
  }
  h1 {
    grid-area: heading;
    font-size: 24px;
    font-weight: 600;
    margin: 0;
  }
  .filters,
  .buttons {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 10px;
  }
  .filters {
    grid-area: filters;
    padding: 16px 20px;
    border: 1px solid var(--el-border-color-light);
    border-radius: 5px;
    background: var(--el-bg-color);
  }
  .filters :deep(.el-input) {
    max-width: 245px;
  }
  .buttons {
    grid-area: actions;
    justify-content: flex-end;
  }
  .buttons :deep(.el-button) {
    margin: 0;
  }
  .buttons { min-width: 0; }
  .filters > :deep(*) { max-width: 100%; }
  @media (max-width: 767px) {
    .record-toolbar:not(.embedded) {
      grid-template-columns: minmax(0, 1fr);
      grid-template-areas: 'heading' 'actions' 'filters';
      gap: 12px;
    }
    .record-toolbar:not(.embedded) .buttons { justify-content: flex-start; }
    .filters { padding: 12px; }
    .filters :deep(:is(.el-input, .el-select)) { width: 100% !important; max-width: none; }
  }
  .embedded {
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas: 'filters actions';
    padding-bottom: 14px;
    border-bottom: 1px solid var(--el-border-color-lighter);
  }
  .embedded .filters {
    padding: 0;
    border: 0;
  }
  @media (max-width: 760px) {
    .embedded {
      grid-template-columns: 1fr;
      grid-template-areas: 'filters' 'actions';
    }
  }
</style>
