<script setup lang="ts">
  import {adminMode,adminMay} from '@/api/admin'
  import { formalIdentity, signedIn } from '@/api/hr/session'
  import { hrLoadError } from '@/api/hr/persistence'
  import { computed } from 'vue'
  import { useRoute } from 'vue-router'
  import { useHrStore } from '@/store/modules/hr'
  import { canVisit } from '@/api/hr/permissions'
  const route = useRoute()
  const store = useHrStore()
  const allowed = computed(() => adminMode ? !!route.meta.permission&&adminMay(String(route.meta.permission)):formalIdentity ? !!signedIn.value : canVisit(store.role, route.path))
</script>
<template>
  <el-result v-if="!adminMode && !formalIdentity && hrLoadError" icon="error" title="資料載入受阻" :sub-title="hrLoadError" /><slot
    v-else-if="allowed"
  /><el-result
    v-else
    icon="warning"
    title="無權限"
    sub-title="此模擬角色未獲授權。請切換檢視角色；敏感內容未渲染。"
  />
</template>
