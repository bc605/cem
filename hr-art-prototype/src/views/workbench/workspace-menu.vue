<script setup lang="ts">
  import { computed, ref, watch } from 'vue'
  import { useRoute } from 'vue-router'
  import { ArrowDown, Menu } from '@element-plus/icons-vue'
  import { workspaceIcons as icons } from '@/utils/ui/workspace-icons'
  import { matchesMenuPath, type MenuSection } from '@/utils/navigation/workspace-sections'

  const props = defineProps<{ sections: MenuSection[]; accordion?: boolean }>()
  defineEmits<{ navigate: [] }>()
  const route = useRoute()
  const active = computed(() => String(route.meta.activePath || route.path))
  const open = ref<string[]>([])
  const activeBranch = computed(
    () =>
      props.sections
        .flatMap((s) => s.entries)
        .find((e) => e.children.length && matchesMenuPath(active.value, e.path))?.path
  )
  function expand(path: string) {
    if (props.accordion) open.value = [path]
    else if (!open.value.includes(path)) open.value.push(path)
  }
  watch(
    [active, activeBranch],
    () => {
      if (activeBranch.value) expand(activeBranch.value)
    },
    { immediate: true }
  )
  function toggle(path: string) {
    if (open.value.includes(path)) open.value = open.value.filter((item) => item !== path)
    else expand(path)
  }
</script>
<template>
  <nav class="workspace-menu" aria-label="後台選單">
    <section v-for="section in sections" :key="section.path">
      <h2>{{ section.title }}</h2>
      <div v-for="entry in section.entries" :key="entry.path">
        <template v-if="entry.children.length">
          <button
            type="button"
            class="menu-row"
            :class="{ ancestor: activeBranch === entry.path }"
            :aria-expanded="open.includes(entry.path)"
            :aria-controls="'submenu-' + entry.path"
            @click="toggle(entry.path)"
          >
            <el-icon aria-hidden="true"
              ><component :is="icons[entry.icon || ''] || Menu"
            /></el-icon>
            <span>{{ entry.title }}</span
            ><el-icon class="chevron" aria-hidden="true"><ArrowDown /></el-icon>
          </button>
          <div v-show="open.includes(entry.path)" :id="'submenu-' + entry.path" class="subpages">
            <RouterLink
              v-for="leaf in entry.children"
              :key="leaf.path"
              :to="leaf.path"
              :class="{ selected: matchesMenuPath(active, leaf.path) }"
              :aria-current="matchesMenuPath(active, leaf.path) ? 'page' : undefined"
              @click="$emit('navigate')"
            >
              <el-icon aria-hidden="true"><component :is="icons[leaf.icon || ''] || Menu" /></el-icon>
              <span>{{ leaf.title }}</span>
            </RouterLink>
          </div>
        </template>
        <RouterLink
          v-else
          :to="entry.path"
          class="menu-row"
          :class="{ selected: matchesMenuPath(active, entry.path) }"
          :aria-current="matchesMenuPath(active, entry.path) ? 'page' : undefined"
          @click="$emit('navigate')"
        >
          <el-icon aria-hidden="true"><component :is="icons[entry.icon || ''] || Menu" /></el-icon
          ><span>{{ entry.title }}</span>
        </RouterLink>
      </div>
    </section>
  </nav>
</template>
<style scoped>
  .workspace-menu {
    padding: 0 8px 20px;
    font-family: ui-sans-serif, system-ui, sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Noto Color Emoji";
    color: inherit;
  }
  section > div, .subpages {
    display: grid;
    gap: 4px;
  }
  section > div { padding-bottom: 4px; }
  h2 {
    font-size: 11px;
    line-height: 11px;
    letter-spacing: 0.08em;
    font-weight: 600;
    color: inherit;
    opacity: 0.7;
    margin: 0;
    padding: 18px 10px 6px;
  }
  .menu-row,
  .subpages a {
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-height: 42px;
    padding: 0 20px 0 14px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: inherit;
    text-align: start;
    text-decoration: none;
    font: inherit;
    font-size: 14px;
    line-height: 42px;
    font-weight: 400;
    white-space: nowrap;
    cursor: pointer;
  }
  .menu-row .el-icon,
  .subpages .el-icon {
    font-size: 17px;
    flex: none;
    opacity: 0.85;
  }
  .menu-row .chevron {
    font-size: 13px;
    margin-inline-start: auto;
    transition: transform 0.15s ease;
  }
  .menu-row[aria-expanded='true'] .chevron {
    transform: rotate(180deg);
  }
  .subpages a {
    padding-left: 34px;
  }
  .menu-row:hover,
  .subpages a:hover {
    background: color-mix(in srgb, currentColor 6%, transparent);
  }
  .menu-row.selected, .subpages a.selected {
    color: var(--el-color-primary);
    background: var(--el-color-primary-light-9);
  }
  :global(.menu-left-dark .workspace-menu .selected) {
    background: color-mix(in srgb, var(--el-color-primary) 12%, transparent);
    color: color-mix(in srgb, var(--el-color-primary) 75%, white);
  }
  .workspace-menu :focus-visible {
    outline: 2px solid var(--el-color-primary);
    outline-offset: -2px;
  }
  @media (prefers-reduced-motion: reduce) {
    .menu-row .chevron {
      transition: none;
    }
  }
</style>
