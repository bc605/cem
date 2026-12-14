<script setup lang="ts">
  import { useRoute } from 'vue-router'
  import BackendSettings from './backend-settings.vue'
  import HrAccessBoundary from '../modules/hr-access-boundary.vue'
  const route = useRoute()
</script>
<template>
  <div><HrAccessBoundary>
    <BackendSettings
      :key="String(route.name)"
      :kind="
        route.name === 'HrClockPointSettings'
          ? 'point'
          : route.name === 'HrLeaveTypeSettings'
            ? 'leave'
            : 'duty'
      "
    />
  </HrAccessBoundary></div>
</template>
