<script setup lang="ts">
  import { ref } from 'vue'
  import { provideAttendance } from '@/api/admin-attendance'
  import EmployeeAccess from '../hr/employee-profile/employee-access.vue'
  import History from '../hr/employee-profile/employee-attendance-history.vue'
  const emit = defineEmits(['changed'])
  const props = defineProps<{
    person: { id: string; companyId: number; departmentId: number | null; status: string }
  }>()
  provideAttendance(
    () => props.person,
    () => props.person.id
  )
  const tab = ref('settings')
</script>
<template>
  <el-tabs v-model="tab"
    ><el-tab-pane label="設定" name="settings"
      ><EmployeeAccess
        @changed="emit('changed')"
        v-if="tab === 'settings'"
        :employee-id="person.id"
        :active="person.status === 'active'" /></el-tab-pane
    ><el-tab-pane label="紀錄" name="history"
      ><History v-if="tab === 'history'" :employee-id="person.id" /></el-tab-pane
  ></el-tabs>
</template>
