<script setup lang="ts">
  import HrPagedList from "../modules/hr-paged-list.vue"
  import { computed, ref } from 'vue'
  import { ElMessage, ElMessageBox } from 'element-plus'
  import { useHrStore } from '@/store/modules/hr'
  import { accountActions, accountStatus, allowedAccountStates } from '@/api/hr/accounts'
  import { can } from '@/api/hr/permissions'
  import type { AccountAction } from '@/types/hr'
  const props = defineProps<{ employeeId: string }>()
  const store = useHrStore()
  const canManageAccount = computed(() => can(store.role, 'accounts'))
  const account = computed(() =>
    store.state.accounts.find((a) => a.employeeId === props.employeeId)
  )
  const history = computed(() =>
    store.state.accountAudit.filter((a) => a.employeeId === props.employeeId)
  )
  const actions = computed(() =>
    accountActions.filter(
      (action) =>
        !action.startsWith('模擬') &&
        action !== '重設' &&
        allowedAccountStates[action].includes(accountStatus(store.state, props.employeeId))
    )
  )
  const oneTimePassword = ref('')
  function setPassword() {
    try {
      if ((oneTimePassword.value || '').length < 8) throw Error('一次性密碼至少 8 個字元')
      store.manageAccount(props.employeeId, '重設', '管理員設定或重設密碼', true)
      oneTimePassword.value = ''
      ElMessage.success('密碼已設定；輸入值已清除且未寫入模擬資料')
    } catch (e) {
      oneTimePassword.value = ''
      ElMessage.error((e as Error).message)
    }
  }
  async function act(action: AccountAction) {
    try {
      let reason = '',
        confirmed = false
      if (['停用', '解鎖', '重設'].includes(action)) {
        const result = await ElMessageBox.prompt(
          `確認對 ${props.employeeId} 執行${action}，請填原因。`,
          '帳號操作二次確認',
          {
            inputValidator: (value: string) => !!value?.trim() || '請填寫原因',
            confirmButtonText: '確認帳號操作',
            cancelButtonText: '取消'
          }
        )
        reason = result.value
        confirmed = true
      }
      store.manageAccount(props.employeeId, action, reason, confirmed)
      ElMessage.success(`${action}完成；未產生密碼或寄送郵件`)
    } catch (e) {
      if (e instanceof Error) ElMessage.error(e.message)
    }
  }
</script>
<template>
  <section class="mt-5"
    ><el-divider content-position="left">登入帳號</el-divider
    ><el-alert
      title="帳號流程不保存密碼；帳號操作與人事資料分開保存。"
      type="info"
      :closable="false"
    />
    <p class="my-4">前台帳號狀態：{{ accountStatus(store.state, employeeId) }}</p>
    <template v-if="canManageAccount">
      <el-descriptions :column="1" border
        ><el-descriptions-item label="登入識別（員編）">{{
          account?.identifier || '未建立'
        }}</el-descriptions-item
        ><el-descriptions-item label="建立時間">{{
          account?.createdAt || '—'
        }}</el-descriptions-item
        ><el-descriptions-item label="最後登入檢查">{{
          account?.lastLogin || '尚無紀錄'
        }}</el-descriptions-item
        ><el-descriptions-item label="最近重設">{{
          account?.lastReset || '尚無紀錄'
        }}</el-descriptions-item></el-descriptions
      >
      <div class="my-4 flex flex-wrap gap-2"
        ><el-button v-for="action in actions" :key="action" @click="act(action)">{{
          action
        }}</el-button></div
      >
      <el-form label-position="top" class="mt-4">
        <el-form-item label="設定或重設密碼（只使用這一次）">
          <el-input
            v-model="oneTimePassword"
            type="password"
            show-password
            autocomplete="new-password"
            placeholder="至少 8 個字元；成功後立即清除"
          />
        </el-form-item>
        <el-button :disabled="account?.status !== '啟用'" @click="setPassword"
          >設定或重設密碼</el-button
        >
      </el-form>
      <p>只提供目前狀態的合法操作。停用後需重新啟用；鎖定需先解鎖。重設只允許啟用帳號。</p>
      <el-divider content-position="left">帳號狀態驗證</el-divider>
      <el-button :disabled="account?.status !== '啟用'" @click="act('模擬鎖定')"
        >驗證鎖定</el-button
      >
      <el-button @click="act('模擬登入')">登入狀態檢查</el-button>
      <p class="my-4">鎖定測試只適用啟用帳號；登入檢查可重現其他狀態的拒絕，不建立會話。</p>
      <HrPagedList :rows="history" v-slot="{ pageRows }"><ArtTable height="auto" :show-table-header="false" :data="pageRows" empty-text="尚無帳號操作"
        ><el-table-column prop="at" label="時間" min-width="180" /><el-table-column
          prop="actor"
          label="角色" /><el-table-column prop="action" label="動作" /><el-table-column
          label="前後狀態"
          ><template #default="{ row }"
            >{{ row.before }} → {{ row.after }}</template
          ></el-table-column
        ><el-table-column prop="outcome" label="結果" /><el-table-column
          prop="reason"
          label="原因"
          min-width="160"
      /></ArtTable></HrPagedList> </template
    ><el-alert
      v-else
      title="目前角色僅可查看狀態；切換到獲授權的系統管理員即可在此操作帳號。"
      type="warning"
      :closable="false"
    />
  </section>
</template>
