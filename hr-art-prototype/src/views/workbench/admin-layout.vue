<script setup lang="ts">
  import { onBeforeUnmount, watch } from 'vue'
  import { useRoute, useRouter } from 'vue-router'
  import { ElMessage } from 'element-plus'
  import AppLayout from '@/views/index/index.vue'
  import { admin, logoutAdmin } from '@/api/admin'
  import { adminMenu, menuTrail } from '@/utils/navigation/admin-menu'
  import { useMenuStore } from '@/store/modules/menu'
  import { useWorktabStore } from '@/store/modules/worktab'
  import { useSettingStore } from '@/store/modules/setting'
  import { useCommon } from '@/hooks/core/useCommon'
  import { setWorktab } from '@/utils/navigation/worktab'
  import { BackendHttpError } from '@/api/hr/backend-core'
  const router = useRouter()
  const route = useRoute()
  const menus = useMenuStore()
  const tabs = useWorktabStore()
  const settings = useSettingStore()
  const { scrollToTop } = useCommon()

  // 每次切頁均會更新登入資料。僅在帳號或授權有變化時重建選單及清除舊頁籤。
  watch(
    () => JSON.stringify([
      admin.value?.id,
      admin.value?.grants.map(g => [g.companyId, g.permission]).sort(),
      admin.value?.departmentGrants.map(g => [g.companyId, g.departmentId, g.permission, g.inheritable]).sort()
    ]),
    () => {
      tabs.clearAll()
      menus.setMenuList(adminMenu())
      menus.setHomePath('/workspace')
    },
    { immediate: true }
  )
  watch(
    [() => route.fullPath, () => menus.menuList, () => settings.showWorkTab],
    () => {
      if (!admin.value || !route.meta.permission) return
      const leaf = menuTrail(menus.menuList, route.path).at(-1)
      if (!leaf || leaf.children?.length) return
      setWorktab({ ...route, meta: { ...route.meta, icon: leaf.meta.icon } })
      scrollToTop()
    },
    { immediate: true }
  )
  onBeforeUnmount(() => {
    tabs.clearAll()
    menus.setMenuList([])
  })
  async function logout() {
    try {
      await logoutAdmin()
    } catch (e) {
      if (!(e instanceof BackendHttpError && e.status === 401)) {
        ElMessage.error((e as Error).message)
        return
      }
    }
    await router.replace({ name: 'AdminLogin' })
  }
</script>
<template>
  <AppLayout class="admin-layout">
    <template #account>
      <span class="text-sm text-g-700 max-sm:hidden max-w-36 truncate">{{ admin?.login }}</span>
      <el-button class="mr-4" size="small" @click="logout">登出</el-button>
    </template>
  </AppLayout>
</template>
