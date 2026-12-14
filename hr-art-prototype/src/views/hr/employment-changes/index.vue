<script setup lang="ts">
  import { onMounted, ref } from 'vue'
  import { ElMessage } from 'element-plus'
  import HrAccessBoundary from '../modules/hr-access-boundary.vue'
  import EmploymentHistory from '../employee-profile/employment-history.vue'
  import EmploymentChangeDialog from './change-dialog.vue'
  import { backendCore, unitKey } from '@/api/hr/backend-core'
  import type { OrganizationUnit } from '@/types/hr'
  const units = ref<OrganizationUnit[]>([])
  const open = ref(false),
    revision = ref(0)
  function orgName(type: OrganizationUnit['type'], id: number | null) {
    return id == null
      ? '—'
      : units.value.find((u) => u.id === unitKey(type, id))?.name || String(id)
  }
  onMounted(async () => {
    try {
      units.value = await backendCore.organizations()
    } catch (e) {
      ElMessage.error((e as Error).message)
    }
  })
</script>
<template>
  <main class="hr-page"><HrAccessBoundary>
      <EmploymentHistory v-model:revision="revision" :org-name="orgName" @edit="open = true" />
      <EmploymentChangeDialog v-if="open" @close="open = false" @saved="revision++" /> </HrAccessBoundary></main>
</template>
<style lang="scss" scoped>
  @use '../style';
</style>
