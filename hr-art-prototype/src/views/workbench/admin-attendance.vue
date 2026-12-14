<script setup lang="ts">
  import { ref, computed, onMounted } from 'vue'
  import { getScopes, provideAttendance } from '@/api/admin-attendance'
  import Settings from '../hr/attendance-settings/backend-settings.vue'
  import Annual from '../hr/annual-leave/index.vue'
  import Schedule from '../hr/schedule/live-schedule.vue'
  defineProps<{ kind: 'point' | 'leave' | 'annual' | 'duty' | 'schedule' }>()
  const scopes = ref<Awaited<ReturnType<typeof getScopes>>>([]),
    loaded = ref(false),
    selected = ref(0),
    error = ref('')
  const current = computed(
    () => scopes.value[selected.value] ?? { companyId: null, departmentId: null }
  )
  provideAttendance(() => current.value)
  async function load() {
    try {
      error.value = ''
      scopes.value = await getScopes()
      loaded.value = true
    } catch (e) {
      error.value = (e as Error).message
    }
  }
  onMounted(load)
</script>
<template>
  <section class="admin-stack"
    ><el-alert v-if="error" :title="error" type="error"
      ><el-button link @click="load">重試</el-button></el-alert
    >
    <el-empty v-else-if="loaded && !scopes.length" description="目前沒有可用的設定範圍" />
    <template v-if="scopes.length">
      <Schedule v-if="kind === 'schedule'" />
      <component v-else :is="kind === 'annual' ? Annual : Settings" :key="kind + selected"
        v-bind="kind === 'annual' ? {} : { kind }">
        <template #scope>
          <el-form-item label="設定範圍">
            <el-select aria-label="設定範圍" v-model="selected" class="scope-picker">
              <el-option v-for="(s,i) in scopes" :key="i" :value="i"
                :label="s.companyId === null ? s.company : s.company + '／' + (s.department || '公司共用')" />
            </el-select>
          </el-form-item>
        </template>
      </component>
    </template>
  </section>
</template>
<style scoped>
  .admin-stack :deep(.admin-query) { margin-bottom: var(--admin-gap); }
  .admin-stack :deep(form.admin-query .el-form-item .el-select.scope-picker) { width: 100%; }
</style>
