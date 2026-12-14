<script setup lang="ts">
  import HrPagedList from "../modules/hr-paged-list.vue"
  import { computed, onMounted, ref } from 'vue'
  import { ElMessage, ElMessageBox } from 'element-plus'
  import { backendCore, backendCoreEnabled } from '@/api/hr/backend-core'
  import type { ApiPosition } from '@/api/hr/backend-core'
  import { useHrStore } from '@/store/modules/hr'
  import HrPageHeader from '../modules/hr-page-header.vue'

  const store = useHrStore()
  const loading = ref(backendCoreEnabled)
  const error = ref('')
  const search = ref('')
  const positions = ref<ApiPosition[]>([])
  const filteredPositions = computed(() =>
    positions.value.filter((p) =>
      (p.name + ' ' + p.code).toLowerCase().includes(search.value.trim().toLowerCase())
    )
  )
  const editing = ref<ApiPosition>()
  const dialogOpen = ref(false)
  const saving = ref(false)
  const saveError = ref('')
  const draftName = ref('')
  const rows = computed(() => {
    const query = search.value.trim().toLocaleLowerCase()
    return store.state.employees.filter((employee) =>
      [employee.title, employee.name, employee.id].some((value) =>
        value.toLocaleLowerCase().includes(query)
      )
    )
  })

  async function loadData() {
    loading.value = true
    error.value = ''
    try {
      positions.value = await backendCore.positions()
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '無法載入職務資料'
    } finally {
      loading.value = false
    }
  }

  function openForm(position?: ApiPosition) {
    editing.value = position
    draftName.value = position?.name ?? ''
    saveError.value = ''
    dialogOpen.value = true
  }

  async function savePosition() {
    if (saving.value) return
    const name = draftName.value.trim()
    if (!name) {
      saveError.value = '請填寫職稱名稱。'
      return
    }
    saving.value = true
    saveError.value = ''
    try {
      if (editing.value) {
        const updated = await backendCore.updatePosition(editing.value.id, {
          name,
          reason: '編輯職務'
        })
        positions.value = positions.value.map((row) => (row.id === updated.id ? updated : row))
      } else {
        positions.value.push(await backendCore.createPosition({ name }))
      }
      dialogOpen.value = false
    } catch (cause) {
      saveError.value = cause instanceof Error ? cause.message : '保存職務失敗'
    } finally {
      saving.value = false
    }
  }

  async function disable(position: ApiPosition) {
    try {
      await ElMessageBox.confirm(`確定停用「${position.name}」？`, '停用職務', {
        confirmButtonText: '停用',
        cancelButtonText: '取消',
        type: 'warning'
      })
      const updated = await backendCore.updatePosition(position.id, {
        status: 'inactive',
        reason: '停用職務'
      })
      positions.value = positions.value.map((row) => (row.id === updated.id ? updated : row))
    } catch (cause) {
      if (cause instanceof Error) ElMessage.error(cause.message)
    }
  }

  onMounted(() => {
    if (backendCoreEnabled) void loadData()
  })
</script>

<template>
  <div>
    <HrPageHeader title="職務管理">
      <el-button
        v-if="backendCoreEnabled"
        type="primary"
        :disabled="loading || !!error"
        @click="openForm()"
      >
        新增職務
      </el-button>
    </HrPageHeader>
    <el-card shadow="never" class="mb-4 search-panel">
      <el-input
        v-model="search"
        clearable
        class="max-w-sm"
        :placeholder="backendCoreEnabled ? '搜尋職務名稱或代碼' : '搜尋職稱、姓名或員工編號'"
        aria-label="搜尋職務"
      />
    </el-card>
    <el-alert v-if="error" :title="error" type="error" :closable="false">
      <el-button @click="loadData">重新載入</el-button>
    </el-alert>
    <el-card v-if="backendCoreEnabled && !error" class="mb-4" shadow="never">
      <HrPagedList :rows="filteredPositions" v-slot="{ pageRows }"><ArtTable
        :data="pageRows"
        :loading="loading"
        :columns="[
          { prop: 'code', label: '代碼' },
          { prop: 'name', label: '名稱' },
          { prop: 'employeeCount', label: '人數' },
          { prop: 'status', label: '狀態', useSlot: true },
          { prop: 'action', label: '操作', useSlot: true }
        ]"
        row-key="id"
      >
        <template #status="{ row }"
          ><el-tag :type="row.status === 'active' ? 'success' : 'info'">{{
            row.status === 'active' ? '啟用' : '停用'
          }}</el-tag></template
        >
        <template #action="{ row }">
          <el-button link type="primary" @click="openForm(row)">編輯</el-button>
          <el-button link type="danger" :disabled="row.status === 'inactive'" @click="disable(row)"
            >停用</el-button
          >
        </template>
      </ArtTable></HrPagedList>
    </el-card>
    <el-dialog
      v-model="dialogOpen"
      :title="editing ? '編輯職務' : '新增職務'"
      width="min(600px, calc(100vw - 32px))"
      :show-close="!saving"
      :close-on-click-modal="!saving"
      :close-on-press-escape="!saving"
    >
      <el-form label-position="top" :disabled="saving" @submit.prevent="savePosition">
        <el-form-item label="名稱" required>
          <el-input v-model="draftName" maxlength="120" />
        </el-form-item>
        <el-alert v-if="saveError" :title="saveError" type="error" :closable="false" show-icon />
      </el-form>
      <template #footer>
        <el-button :disabled="saving" @click="dialogOpen = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="savePosition"> 保存 </el-button>
      </template>
    </el-dialog>
    <el-card v-if="!backendCoreEnabled" shadow="never">
      <template #header>員工現有職稱</template>
      <div v-if="error">
        <el-alert :title="error" type="error" :closable="false" show-icon />
        <el-button class="mt-4" @click="loadData">重新載入</el-button>
      </div>
      <template v-else>
        <HrPagedList :rows="rows" v-slot="{ pageRows }"><ArtTable
          :data="pageRows"
          :loading="loading"
          :columns="[
            { prop: 'title', label: '職稱', useSlot: true },
            { prop: 'id', label: '員工編號' },
            { prop: 'name', label: '姓名' },
            { prop: 'action', label: '操作', useSlot: true }
          ]"
          row-key="id"
        >
          <template #title="{ row }">{{ row.title?.trim() || '未設定' }}</template>
          <template #action="{ row }">
            <RouterLink
              class="text-primary"
              :to="{ name: 'HrEmployeeProfile', params: { id: row.id } }"
            >
              編輯員工主檔
            </RouterLink>
          </template>
        </ArtTable></HrPagedList>
      </template>
    </el-card>
  </div>
</template>
