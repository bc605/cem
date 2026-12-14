<script setup lang="ts">
  import { computed, ref, watch } from 'vue'
  import { ElMessage } from 'element-plus'
  import { z } from 'zod'
  import { call, detail, taipeiDate } from '@/api/crm'
  import { bankOptions, ledger, settlementWriter } from '@/api/settlement'
  const props = defineProps<{ record: z.infer<typeof detail> }>()
  const emit = defineEmits<{ refresh: [] }>()
  const entries = ref<z.infer<typeof ledger>['entries']>([])
  const accounts = ref<z.infer<typeof bankOptions>['items']>([])
  const accountId = ref<number>(),
    date = ref(taipeiDate()),
    amount = ref(''),
    busy = ref(false),
    error = ref('')
  const write = settlementWriter()
  const path = computed(() => 'expense-claims/' + props.record.id)
  watch(
    () => props.record,
    async (r) => {
      try {
        entries.value = (await call(ledger, path.value + '/ledger')).entries
        amount.value = r.outstanding || ''
        if (r.canPay && r.postingStatus === 'posted' && r.settlementStatus !== 'settled') {
          const options = await call(bankOptions, 'bank-accounts')
          const depts = [
            r.department_id,
            ...r.content.lines.flatMap((l) => l.allocations.map((a) => a.departmentId))
          ]
          accounts.value = options.items.filter(
            (b) =>
              b.company_id === r.company_id &&
              b.currency === r.content.currency &&
              (!b.departments.length || depts.every((d) => b.departments.includes(d)))
          )
        }
      } catch (e) {
        error.value = (e as Error).message
      }
    },
    { immediate: true }
  )
  async function save(pay: boolean) {
    if (busy.value) return
    busy.value = true
    error.value = ''
    try {
      await write(z.object({ voucherId: z.number() }), path.value + (pay ? '/pay' : '/post'), {
        version: props.record.version,
        date: date.value,
        ...(pay ? { accountId: accountId.value, amount: amount.value } : {})
      })
      ElMessage.success(pay ? '已登記付款' : '已過帳')
      emit('refresh')
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      busy.value = false
    }
  }
</script>
<template>
  <el-card shadow="never"
    ><template #header
      ><div class="line-head">
        <h2>過帳與付款</h2>
        <span v-if="record.outstanding"
          >應付餘額 {{ record.content.currency }} {{ record.outstanding }}</span
        >
      </div></template
    >
    <el-form
      label-position="top"
      v-if="
        record.postingStatus === 'unposted'
          ? record.canPost
          : record.canPay && record.settlementStatus !== 'settled'
      "
    >
      <div class="grid">
        <el-form-item :label="record.postingStatus === 'posted' ? '實際付款日' : '過帳日'"
          ><el-date-picker v-model="date" value-format="YYYY-MM-DD" :clearable="false"
        /></el-form-item>
        <template v-if="record.postingStatus === 'posted'"
          ><el-form-item label="付款帳戶"
            ><el-select v-model="accountId" aria-label="付款帳戶"
              ><el-option
                v-for="b in accounts"
                :key="b.id"
                :value="b.id"
                :label="b.name" /></el-select
          ></el-form-item>
          <el-form-item label="本次付款金額"
            ><el-input
              v-model="amount"
              aria-label="本次付款金額"
              inputmode="decimal" /></el-form-item
        ></template>
      </div>
      <div class="actions">
        <el-button
          type="primary"
          :loading="busy"
          :disabled="record.postingStatus === 'posted' && (!accountId || !amount)"
          @click="save(record.postingStatus === 'posted')"
          >{{ record.postingStatus === 'posted' ? '登記付款' : '確認過帳' }}</el-button
        >
      </div></el-form
    >
    <el-alert v-if="error" type="error" :title="error" :closable="false" />
    <ArtTable v-if="entries.length" height="auto" :data="entries"
      ><el-table-column prop="id" label="傳票" /><el-table-column
        prop="date"
        label="帳務日期"
        min-width="120" /><el-table-column prop="debit" label="借方" /><el-table-column
        prop="credit"
        label="貸方" /><el-table-column prop="department" label="部門" /><el-table-column
        prop="project"
        label="專案" /><el-table-column prop="amount" label="金額" align="right"
    /></ArtTable>
  </el-card>
</template>
<style scoped src="./expenses.css"></style>
