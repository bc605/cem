<script setup lang="ts">
  import { ref, computed, watch } from 'vue'
  import { payroll, type Payslip } from '@/api/hr/payroll'
  const props = defineProps<{ employeeId: string }>()
  const slips = ref<Payslip[]>([]),
    current = ref(''),
    selected = ref(''),
    tab = ref('current'),
    error = ref(''),
    loading = ref(false)
  const past = computed(() => slips.value.filter((s) => s.month !== current.value))
  const slip = computed(() =>
    slips.value.find((s) => s.month === (tab.value === 'current' ? current.value : selected.value))
  )
  let version = 0
  async function load() {
    const seq = ++version
    slips.value = []
    error.value = ''
    loading.value = true
    try {
      const data = await payroll.slips(props.employeeId)
      if (seq === version) {
        current.value = data.currentMonth
        slips.value = data.slips
        selected.value = past.value[0]?.month ?? ''
      }
    } catch (e) {
      if (seq === version) error.value = (e as Error).message
    } finally {
      if (seq === version) loading.value = false
    }
  }
  watch(
    () => props.employeeId,
    () => {
      tab.value = 'current'
      void load()
    },
    { immediate: true }
  )
  const money = (v: number) => v.toLocaleString('zh-TW')
</script>
<template>
  <div v-loading="loading"
    ><el-tabs v-model="tab"
      ><el-tab-pane label="當期薪資單" name="current" /><el-tab-pane label="過往薪資單" name="past"
    /></el-tabs>
    <el-alert v-if="error" type="error" :title="error"
      ><el-button link @click="load">重試</el-button></el-alert
    >
    <el-select
      v-if="tab === 'past' && past.length"
      v-model="selected"
      aria-label="選擇薪期"
      class="period"
      ><el-option v-for="s in past" :key="s.month" :value="s.month"
    /></el-select>
    <article v-if="slip" class="paper"
      ><header
        ><h2>{{ slip.month.replace('-', ' 年 ') }} 月員工薪資單</h2
        ><dl
          ><div
            v-for="[k, v] in [
              ['工號', slip.code],
              ['員工姓名', slip.name],
              ['到職日', slip.hire || '—'],
              ['給付日', slip.paid],
            ]"
            :key="k"
            ><dt>{{ k }}</dt
            ><dd>{{ v }}</dd></div
          ></dl
        ></header
      >
      <div class="top"
        ><section
          ><h3>基本資訊</h3><p>計薪起日　{{ slip.start }}</p
          ><p>計薪迄日　{{ slip.end }}</p></section
        >
        <section
          ><h3>加班</h3><p>加班時數　{{ slip.overtime }} 小時</p></section
        ><section
          ><h3>請假與出勤</h3><p>事假　{{ slip.personal }} 小時</p
          ><p>病假／生理假　{{ slip.sick }} 小時</p><p>遲到早退　{{ slip.late }} 分鐘</p></section
        ></div
      >
      <div class="bottom"
        ><section
          ><h3>薪資</h3><p v-if="slip.company">{{ slip.company }}</p
          ><p>本薪　{{ money(slip.earnings['本薪']) }}</p></section
        ><section
          ><h3>加項</h3
          ><template v-for="(v, k) in slip.earnings" :key="k"
            ><p v-if="k !== '本薪' && (v || k === '全勤獎金')">{{ k }}　{{ money(v) }}</p></template
          ></section
        ><section
          ><h3>扣項</h3
          ><template v-for="(v, k) in slip.deductions" :key="k"
            ><p v-if="v || ['勞保', '健保', '請假'].includes(String(k))"
              >{{ k }}　{{ money(v) }}</p
            ></template
          ></section
        ><section
          ><h3>備註</h3><p>轉帳小計　{{ money(slip.transfer) }}</p
          ><p>現金小計　{{ money(slip.cash) }}</p
          ><p>扣項小計　{{ money(slip.deducted) }}</p>
          <p v-if="slip.gross != null">合計所得　{{ money(slip.gross) }}</p>
          <p v-if="slip.companyCost != null">合計成本　{{ money(slip.companyCost) }}</p></section
        ></div
      >
      <footer
        >實發薪資 <strong>NT$ {{ money(slip.net) }}</strong></footer
      ></article
    >
    <el-empty
      v-else-if="!loading && !error"
      :description="tab === 'current' ? current + ' 尚無已公開的薪資單' : '尚無過往薪資單'"
  /></div>
</template>
<style scoped>
  .period {
    max-width: 180px;
    margin-bottom: 15px;
  }
  .paper {
    max-width: 1100px;
    margin: auto;
    border: 1px solid var(--el-border-color);
    border-radius: 8px;
    color: var(--el-text-color-primary);
    overflow: hidden;
  }
  .paper header {
    padding: 18px 22px;
  }
  .paper h2 {
    text-align: center;
    margin: 0 0 18px;
    font-size: 21px;
  }
  .paper dl,
  .top,
  .bottom {
    display: grid;
    gap: 1px;
  }
  .paper dl,
  .bottom {
    grid-template-columns: repeat(4, 1fr);
  }
  .top {
    grid-template-columns: repeat(3, 1fr);
  }
  dl {
    margin: 0;
  }
  dt {
    color: var(--el-text-color-secondary);
    font-size: 13px;
  }
  dd {
    margin: 3px 0 0;
  }
  .top,
  .bottom {
    background: var(--el-border-color);
    border-top: 1px solid var(--el-border-color);
  }
  section {
    background: var(--el-bg-color);
  }
  h3 {
    background: var(--el-fill-color-light);
    margin: 0;
    padding: 8px 14px;
    font-size: 14px;
  }
  p {
    margin: 8px 14px;
    font-variant-numeric: tabular-nums;
  }
  .paper footer {
    text-align: right;
    border-top: 1px solid var(--el-border-color);
    padding: 14px 20px;
  }
  .paper strong {
    margin-left: 14px;
    font-size: 22px;
  }
  @media (max-width: 720px) {
    .paper dl,
    .top,
    .bottom {
      grid-template-columns: repeat(2, 1fr);
    }
  }
</style>
