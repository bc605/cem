<script setup lang="ts">
  import HrPageHeader from '../modules/hr-page-header.vue'
  import { useRoute, useRouter } from 'vue-router'
  const route = useRoute(),
    router = useRouter()
  function retry() {
    const target = String(route.query.requested || '/hr/dashboard')
      .toLowerCase()
      .replace(/\/$/, '')
    void router.push(target.startsWith('/hr/') ? target : '/hr/dashboard')
  }
  defineOptions({ name: 'HrAccessDenied' })
</script>
<template>
  <div
    ><HrPageHeader title="無權限" /><el-result
      icon="warning"
      title="此角色未獲授權"
      sub-title="目前帳號未獲得此頁權限，系統未載入頁面內容。"
      ><template #extra
        ><el-button type="primary" @click="retry">重新檢查權限</el-button
        ><el-button @click="router.push('/hr/dashboard')">回到儀表板</el-button></template
      ></el-result
    ></div
  >
</template>
