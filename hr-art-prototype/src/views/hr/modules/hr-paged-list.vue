<script setup lang="ts" generic="T">
  import { adminMode } from '@/config/admin-mode'
  import { computed, ref, watch } from 'vue'
  const props = defineProps<{ rows: readonly T[] }>()
  defineSlots<{ default(props: { pageRows: T[] }): unknown }>()
  const page = ref(1)
  const size = ref(adminMode ? 25 : 20)
  watch(
    [() => props.rows, size],
    () => {
      page.value = 1
    },
    { flush: 'sync' }
  )
  const pageRows = computed(() =>
    props.rows.slice((page.value - 1) * size.value, page.value * size.value)
  )
</script>
<template>
  <div class="hr-paged-list">
    <slot :page-rows="pageRows" />
    <nav aria-label="列表分頁">
      <el-pagination
        v-model:current-page="page"
        v-model:page-size="size"
        :page-sizes="adminMode ? [25, 50, 100] : [10, 20, 50, 100]"
        :total="rows.length"
        :pager-count="5"
        layout="total, sizes, prev, pager, next"
        small
        background
      />
    </nav>
  </div>
</template>
<style scoped>
  .hr-paged-list {
    min-width: 0;
  }
  nav {
    display: flex;
    justify-content: flex-end;
    margin-top: 12px;
  }
  nav :deep(.el-pagination) {
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 4px;
  }
</style>
