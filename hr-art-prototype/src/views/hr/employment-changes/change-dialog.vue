<script setup lang="ts">
  import { computed, onMounted, ref } from 'vue'
  import { ElMessage } from 'element-plus'
  import { backendCore, unitKey, unitNumber, type ApiEmployee } from '@/api/hr/backend-core'
  import { today } from '@/api/hr/attendance-settings'
  import type { OrganizationUnit } from '@/types/hr'
  const props = defineProps<{ employeeId?: string }>()
  const emit = defineEmits<{ close: []; saved: [] }>()
  const people = ref<ApiEmployee[]>([]),
    units = ref<OrganizationUnit[]>([])
  const id = ref(props.employeeId || ''),
    kind = ref('調動'),
    date = ref(today()),
    reason = ref('')
  const company = ref<number>(),
    department = ref<number>(),
    team = ref<number | null>(null)
  const busy = ref(false),
    error = ref('')
  const employee = computed(() => people.value.find((e) => e.id === id.value))
  function selectPerson() {
    company.value = employee.value?.companyId
    department.value = employee.value?.departmentId
    team.value = employee.value?.teamId ?? null
  }
  function options(type: OrganizationUnit['type'], parent?: string) {
    return units.value.filter(
      (u) => u.status === '啟用' && u.type === type && (!parent || u.parentId === parent)
    )
  }
  onMounted(async () => {
    try {
      ;[people.value, units.value] = await Promise.all([
        backendCore.employees(),
        backendCore.organizations()
      ])
      selectPerson()
    } catch (e) {
      error.value = (e as Error).message
    }
  })
  async function save() {
    if (!employee.value || !reason.value.trim() || !date.value) {
      error.value = '請選擇員工、生效日並填寫原因'
      return
    }
    const patch: Partial<ApiEmployee> = {}
    if (kind.value === '調動') {
      if (!company.value || !department.value) {
        error.value = '請選擇調入公司與部門'
        return
      }
      Object.assign(patch, {
        companyId: company.value,
        departmentId: department.value,
        teamId: team.value || null
      })
    } else if (kind.value === '轉正') patch.employmentStage = 'regular'
    else
      patch.status =
        kind.value === '留停' ? 'on_leave' : kind.value === '離職' ? 'departed' : 'active'
    const current = employee.value
    if ((Object.keys(patch) as (keyof ApiEmployee)[]).every((k) => patch[k] === current[k])) {
      error.value = '請選擇與目前任職資料不同的異動'
      return
    }
    busy.value = true
    try {
      await backendCore.updateEmployee(id.value, {
        ...patch,
        effectiveDate: date.value,
        reason: reason.value.trim()
      })
      ElMessage.success('任職異動已儲存')
      emit('saved')
      emit('close')
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      busy.value = false
    }
  }
  async function clearDepartment(){
    department.value=undefined
    team.value=null
  }
</script>
<template>
  <el-dialog
    :model-value="true"
    title="新增任職異動"
    width="min(600px, 95vw)"
    append-to-body
    @close="emit('close')"
  >
    <el-alert v-if="error" :title="error" type="error" :closable="false" />
    <el-form label-position="top" class="fields" :disabled="busy">
      <el-form-item label="員工" required
        ><el-select v-model="id" :disabled="!!props.employeeId" filterable @change="selectPerson">
          <el-option
            v-for="e in people"
            :key="e.id"
            :value="e.id"
            :label="e.name + ' · ' + e.id" /></el-select
      ></el-form-item>
      <el-form-item label="異動類型"
        ><el-select v-model="kind"
          ><el-option
            v-for="k in ['調動', '轉正', '留停', '復職', '離職']"
            :key="k"
            :value="k" /></el-select
      ></el-form-item>
      <template v-if="kind === '調動'">
        <el-form-item label="調入公司" required
          ><el-select
            v-model="company"
            filterable
            @change="clearDepartment"
            ><el-option
              v-for="u in options('company')"
              :key="u.id"
              :label="u.name"
              :value="unitNumber(u.id, 'company')" /></el-select
        ></el-form-item>
        <el-form-item label="調入部門" required
          ><el-select v-model="department" :disabled="!company" filterable @change="team = null"
            ><el-option
              v-for="u in options('department', unitKey('company', company || 0))"
              :key="u.id"
              :label="u.name"
              :value="unitNumber(u.id, 'department')" /></el-select
        ></el-form-item>
        <el-form-item label="調入組別"
          ><el-select
            v-model="team"
            :disabled="!department"
            clearable
            filterable
            :value-on-clear="null"
            placeholder="未分組"
            ><el-option
              v-for="u in options('team', unitKey('department', department || 0))"
              :key="u.id"
              :label="u.name"
              :value="unitNumber(u.id, 'team')" /></el-select
        ></el-form-item>
      </template>
      <el-form-item label="生效日" required
        ><el-date-picker v-model="date" value-format="YYYY-MM-DD" :clearable="false"
      /></el-form-item>
      <el-form-item class="reason" label="異動原因" required
        ><el-input v-model="reason" type="textarea" maxlength="500" :rows="2"
      /></el-form-item>
    </el-form>
    <template #footer
      ><el-button @click="emit('close')">取消</el-button
      ><el-button type="primary" :loading="busy" @click="save">儲存異動</el-button></template
    >
  </el-dialog>
</template>
<style scoped>
  .fields {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
    gap: 0 16px;
  }
  .reason {
    grid-column: 1/-1;
  }
</style>
