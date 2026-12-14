<script setup lang="ts">
  import WorkspaceMenu from './workspace-menu.vue'
  import { Expand, Fold } from '@element-plus/icons-vue'
  import { workspaceSections, matchesMenuPath } from '@/utils/navigation/workspace-sections'
  import { computed, ref, watch } from 'vue'
  import { useRoute } from 'vue-router'
  import { allowedPage, formalPages } from '@/router/routes/employee-session'
  import { routeModules } from '@/router/modules'
  import { signedIn } from '@/api/hr/session'
  import { admin, adminMode, adminMay } from '@/api/admin'
  import { adminPages } from '@/router/routes/admin-session'
  defineEmits<{ logout: [] }>()
  const route = useRoute()
  const expanded = ref(false)
  const collapsed = ref(false)
  watch(
    () => route.path,
    () => {
      expanded.value = false
    }
  )
  const sections = computed(() =>
    workspaceSections(routeModules, (path) => {
      if (adminMode) {
        const page = adminPages.find((p) => p.path === path)
        return !!page && adminMay(page.meta.permission)
      }
      const page = formalPages.find((p) => p.path === path)
      return !!page && allowedPage(page.meta)
    })
  )
  const currentGroup = computed(() =>
    sections.value.find((group) =>
      group.entries.some((entry) => matchesMenuPath(route.path, entry.path))
    )
  )
  const currentBranch = computed(() =>
    currentGroup.value?.entries.find((entry) => matchesMenuPath(route.path, entry.path))
  )
</script>
<template>
  <div class="office" :class="{ collapsed }">
    <aside :class="{ expanded }">
      <div class="brand"
        ><ArtLogo :size="32" aria-hidden="true" /><span>和光工作台</span
        ><button
          class="toggle"
          type="button"
          :aria-expanded="expanded"
          aria-controls="office-nav"
          @click="expanded = !expanded"
          >選單</button
        ></div
      >
      <WorkspaceMenu id="office-nav" :sections="sections" @navigate="expanded = false" />
    </aside>
    <div class="work-area">
      <header>
        <div class="trail">
          <el-button
            class="collapse-trigger"
            text
            :icon="collapsed ? Expand : Fold"
            :aria-label="collapsed ? '展開側欄' : '收合側欄'"
            :aria-expanded="!collapsed"
            aria-controls="office-nav"
            @click="collapsed = !collapsed"
          />
          <ol aria-label="目前位置">
            <li v-if="currentGroup">{{ currentGroup.title }}</li>
            <li v-if="currentBranch?.children.length">{{ currentBranch.title }}</li>
            <li aria-current="page">{{ route.meta.title || currentBranch?.title || '和光工作台' }}</li>
          </ol>
        </div>
        <div class="account"
          ><RouterLink v-if="!adminMode" to="/employee/home">員工工作台</RouterLink
          ><span>{{ adminMode ? admin?.login : signedIn?.name }}</span
          ><el-button size="small" @click="$emit('logout')">登出</el-button></div
        ></header
      >
      <main class="page-body"><RouterView :key="route.path" /></main>
    </div>
  </div>
</template>
<style scoped>
  .office {
    display: grid;
    grid-template-columns: clamp(194px, 20vw, 232px) minmax(0, 1fr);
    min-height: 100dvh;
    background: var(--el-bg-color-page);
    color: var(--el-text-color-primary);
  }
  aside {
    background: var(--el-bg-color);
    border-right: 1px solid var(--el-border-color-light);
    position: sticky;
    top: 0;
    align-self: start;
    height: 100dvh;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
  }
  #office-nav {
    min-height: 0;
    overflow-y: auto;
    scrollbar-width: thin;
  }
  .brand {
    font-weight: 700;
    font-size: 1.18rem;
    padding: 14px 18px;
    gap: 9px;
    border-bottom: 1px solid var(--el-border-color-light);
    display: flex;
    align-items: center;
    justify-content: flex-start;
  }
  .toggle {
    display: none;
  }
  .work-area {
    min-width: 0;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    min-height: 61px;
    padding: 10px clamp(14px, 2vw, 32px);
    background: var(--el-bg-color);
    border-bottom: 1px solid var(--el-border-color-light);
  }
  .trail,
  .account {
    font-size: 0.875rem;
  }
  .trail {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .collapse-trigger {
    font-size: 19px;
    padding: 6px;
    margin-left: -6px;
  }
  .trail ol {
    display: flex;
    flex-wrap: wrap;
    color: var(--el-text-color-regular);
    line-height: 1.6;
  }
  .trail li + li::before {
    content: '/';
    margin-inline: 9px;
    color: var(--el-text-color-placeholder);
  }
  .account {
    display: flex;
    align-items: center;
    gap: 14px;
  }
  .account a {
    color: var(--el-color-primary);
  }
  .page-body {
    background: var(--el-bg-color);
    margin: clamp(12px, 2vw, 30px);
    padding: clamp(14px, 2vw, 24px);
    border: 1px solid var(--el-border-color-light);
    border-radius: 8px;
    min-width: 0;
  }
  .page-body:has(> .hr-page) {
    padding: 0;
    background: transparent;
    border: 0;
  }
  @media (min-width: 761px) {
    .office.collapsed {
      grid-template-columns: minmax(0, 1fr);
    }
    .office.collapsed aside {
      display: none;
    }
  }
  @media (max-width: 760px) {
    .collapse-trigger {
      display: none;
    }
    .office {
      display: block;
    }
    aside {
      position: relative;
      height: auto;
      padding: 10px 14px;
      border: 0;
    }
    .brand {
      padding: 4px 0;
      border: 0;
    }
    .toggle {
      display: block;
      margin-inline-start: auto;
      border: 1px solid var(--el-border-color);
      border-radius: 4px;
      background: var(--el-bg-color);
      color: inherit;
      padding: 4px 10px;
    }
    aside:not(.expanded) #office-nav {
      display: none;
    }
    aside.expanded #office-nav {
      max-height: 65dvh;
      padding-bottom: 12px;
    }
  }
</style>
