<script setup lang="ts">
  import LiveDashboard from './live-dashboard.vue'
  import { backendCoreEnabled } from '@/api/hr/backend-core'
  import { computed } from 'vue'
  import { useRouter } from 'vue-router'
  import HrAccessBoundary from '../modules/hr-access-boundary.vue'
  import HrPageHeader from '../modules/hr-page-header.vue'
  import { useHrWorkspace } from '../composables/useHrWorkspace'
  import ArtStatsCard from '@/components/core/cards/art-stats-card/index.vue'
  import { ArrowRight } from '@element-plus/icons-vue'
  defineOptions({ name: 'HrDashboard' })
  const { s, view, pending, go, canPeople, canAttendance } = useHrWorkspace()
  const router = useRouter()
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' })
  const onDuty = computed(() => {
    const latest = new Map<string, (typeof s.clockEvents)[number]>()
    for (const event of [...s.clockEvents].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt)))
      latest.set(event.employeeId, event)
    const eventIds = [...latest.values()]
      .filter(
        (item) =>
          item.action === '上班' && Date.now() - Date.parse(item.occurredAt) <= 36 * 60 * 60 * 1000
      )
      .map((item) => item.employeeId)
    const legacyIds = s.attendance
      .filter((item) => item.date === today && item.clockIn && !item.clockOut)
      .map((item) => item.employee)
    const ids = new Set([...eventIds, ...legacyIds])
    return s.employees.filter((item) => ids.has(item.id))
  })
</script>
<template>
  <LiveDashboard v-if="backendCoreEnabled"/>
  <div v-else class="hr-page">
    <HrPageHeader :title="view"></HrPageHeader>
    <HrAccessBoundary>
      <div>
        <div class="stats"
          ><button v-if="canPeople" @click="go('人員管理', '在職')"
            ><ArtStatsCard
              title="在職同仁"
              :count="s.employees.filter((x) => x.status === '在職').length"
              description="查看團隊名單 ↗" /></button
          ><button v-if="canAttendance" @click="go('出勤審核')"
            ><ArtStatsCard
              title="待處理出勤"
              :count="pending"
              description="補卡申請待核定 ↗" /></button
          ><button v-if="canAttendance" @click="router.push('/employee/attendance')"
            ><ArtStatsCard
              title="目前值班人員"
              :count="onDuty.length"
              description="已上班、未下班的即時打卡狀態 ↗" /></button
          ><button v-if="canAttendance" @click="go('排班管理')"
            ><ArtStatsCard
              title="已發布班次"
              :count="s.schedule.filter((x) => x.status === '已發布').length"
              description="正式班表與發布紀錄 ↗"
          /></button>
        </div>
        <div class="dashboard-grid"
          ><ElCard class="panel"
            ><div class="panel-title"
              ><div><h2>本期作業進度</h2><p>人員設定與出勤作業</p></div
              ><el-tag>本期作業</el-tag></div
            ><div
              v-for="(step, i) in [
                {
                  title: '組織架構與人員主檔',
                  desc: '公司、部門、組別與有效任職關係',
                  page: '組織管理',
                  done: true
                },
                {
                  title: '逐人確認出勤設定',
                  desc: '出勤設定群組仍以員工為單位保存與生效',
                  page: '人員管理',
                  done: true
                },
                {
                  title: '處理出勤異常並月結',
                  desc: pending + ' 筆補卡申請待處理',
                  page: '出勤審核',
                  done: s.closed
                }
              ].filter((item) => (item.page === '人員管理' ? canPeople : canAttendance))"
              :key="step.title"
              class="step"
              ><span :class="['step-number', { done: step.done }]">{{
                step.done ? '✓' : i + 1
              }}</span
              ><div
                ><h3>{{ step.title }}</h3
                ><p>{{ step.desc }}</p></div
              ><el-button text @click="go(step.page)"
                >前往 <el-icon><ArrowRight /></el-icon></el-button></div
          ></ElCard>
          <ElCard v-if="canAttendance" class="panel attention"
            ><span class="section-kicker">ACTION CENTER</span><h2>今天，先處理這些</h2
            ><p>讓人事作業順利向前。</p
            ><button class="task-card" @click="go('出勤審核')"
              ><span class="task-icon">◷</span
              ><div
                ><b>{{ pending }} 筆補卡待審核</b><small>原始打卡保留，核定結果另存</small></div
              ><span>↗</span></button
            ><button class="task-card" @click="go('排班管理')"
              ><span class="task-icon purple">▦</span
              ><div><b>確認下週班表</b><small>逐人資格確認後發布</small></div
              ><span>↗</span></button
            ><div class="note"
              >共用設定 → 人員套用 → 日常作業<br />出勤設定以個人指派為核心。</div
            ></ElCard
          ></div
        >
        <ElCard class="panel"
          ><div class="panel-title"
            ><div><h2>最近操作</h2><p>每一步異動都有跡可循</p></div
            ><el-button text @click="go('規格與稽核')">所有紀錄 →</el-button></div
          ><el-empty
            v-if="!s.logs.length"
            description="開始一項人事作業，紀錄會顯示在這裡"
            :image-size="55"
          /><div :key="l.at + l.action" v-for="l in s.logs.slice(0, 4)" class="log-line"
            ><span>{{ l.action }}</span
            ><small>{{ l.at }}</small></div
          ></ElCard
        >
        <ElCard v-if="canAttendance" class="panel on-duty-panel">
          <div class="panel-title">
            <div
              ><h2>目前值班人員</h2><p>{{ today }} · 已完成上班打卡、尚未下班的同仁</p></div
            >
            <el-button type="primary" plain @click="router.push('/employee/attendance')"
              >開啟員工前台示範</el-button
            >
          </div>
          <el-empty
            v-if="!onDuty.length"
            description="目前沒有已上班且未下班的打卡紀錄；可從員工前台示範建立。"
            :image-size="55"
          />
          <div v-else class="on-duty-list">
            <div v-for="item in onDuty" :key="item.id" class="on-duty-person">
              <span class="on-duty-dot"></span
              ><div
                ><b>{{ item.name }}</b
                ><small>{{ item.dept }} · {{ item.title }}</small></div
              ><el-tag type="success" effect="light">值班中</el-tag>
            </div>
          </div>
        </ElCard>
      </div>
    </HrAccessBoundary>
  </div>
</template>
<style lang="scss" scoped>
  @use '../style';
  .on-duty-list {
    display: grid;
    gap: 10px;
  }
  .on-duty-person {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 13px;
    border: 1px solid var(--default-border);
    border-radius: 9px;
  }
  .on-duty-person > div {
    flex: 1;
  }
  .on-duty-person small {
    display: block;
    margin-top: 4px;
  }
  .on-duty-dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: var(--el-color-success);
    box-shadow: 0 0 0 4px var(--el-color-success-light-8);
  }
</style>
