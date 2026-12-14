<script setup lang="ts">
  import { watch } from 'vue'
  import { useRoute, useRouter } from 'vue-router'
  import { useHrStore } from '@/store/modules/hr'
  import { adminMode } from '@/api/admin'
  import { canVisit } from '@/api/hr/permissions'
  const store = useHrStore(),
    route = useRoute(),
    router = useRouter()
  watch(
    () => store.role,
    () => {
      if (!adminMode && !canVisit(store.role, route.path)) void router.replace({ path: '/hr/dashboard' })
    }
  )

  defineProps<{ title: string; description?: string }>()
</script>
<template>
  <div class="flex flex-wrap items-center justify-between gap-5 mb-6"
    ><div
      ><h1 class="text-2xl font-semibold mb-2">{{ title }}</h1
      ><p v-if="description" class="text-sm text-g-600">{{ description }}</p></div
    ><div class="ml-auto flex flex-wrap justify-end items-center gap-2"><slot /></div
  ></div>
</template>
