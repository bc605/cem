<script setup lang="ts">
  import { useRoute, useRouter } from 'vue-router'

  const route = useRoute()
  const router = useRouter()
  const targets: Record<string, string> = {
    '/hr/people/accounts': '/hr/people/employees',
    '/hr/attendance/schedule': '/hr/attendance-settings/schedule',
    '/hr/attendance/schedule-review': '/hr/people/schedule-review',
    '/hr/attendance/clock': '/hr/people/clock',
    '/hr/attendance/leave-review': '/hr/people/leave-records',
    '/hr/attendance/worklogs': '/hr/people/worklogs',
    '/hr/leave': '/hr/people/leave-records',
    '/hr/schedule': '/hr/attendance-settings/schedule',
    '/hr/attendance/basics': '/hr/attendance-settings/shifts',
    '/hr/attendance/calendar': '/hr/attendance-settings/shifts',
    '/hr/attendance/groups': '/hr/attendance-settings/shifts',
    '/hr/attendance/assignments': '/hr/people/employees',
    '/hr/attendance/workdays': '/hr/attendance-settings/schedule',
    '/hr/attendance/closing': '/hr/people/clock'
  }
  void router.replace({
    path: targets[route.path] || '/hr/dashboard',
    query: route.query,
    hash: route.hash
  })
</script>

<template><div /></template>
