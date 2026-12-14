<script setup lang="ts">
  import { adminMode } from '@/config/admin-mode'
  import type { ColumnOption } from '@/types/component'

  defineProps<{ loading?: boolean; plain?: boolean }>()
  defineEmits<{ refresh: [] }>()
  const columns = defineModel<ColumnOption[]>('columns')
</script>

<template>
  <slot v-if="plain" />
  <el-card v-else-if="!adminMode" shadow="never"><slot /></el-card>
  <div v-else class="admin-table-panel admin-surface">
    <ArtTableHeader
      v-model:columns="columns"
      :layout="columns?.length ? 'refresh,size,fullscreen,columns,settings' : 'refresh,size,fullscreen,settings'"
      :loading="loading"
      full-class="admin-table-panel"
      @refresh="$emit('refresh')"
    >
      <template #left><div class="panel-actions"><slot name="actions" /></div></template>
    </ArtTableHeader>
    <slot />
  </div>
</template>

<style scoped>
  .admin-table-panel { display: grid; gap: 12px; align-content: start; grid-template-columns: minmax(0, 1fr); }
  .admin-table-panel.el-full-screen { overflow: auto; border-radius: 0; }
  .panel-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .panel-actions :deep(.el-button + .el-button) { margin-left: 0; }
  .admin-table-panel :deep(.el-pagination) { justify-content: flex-end; gap: 4px; flex-wrap: wrap; }
  .admin-table-panel :deep(.el-tag) { border-radius: 999px; }
  .admin-table-panel :deep(.el-table__header .cell) { white-space: nowrap; }
  .admin-table-panel :deep(.el-table .el-button.is-link:not(.el-button--danger)) { color: var(--el-color-primary); }
  .admin-table-panel :deep(.art-table a) { color: var(--el-color-primary); }
  .admin-table-panel :deep(.art-table a:hover) { text-decoration: underline; }
</style>
