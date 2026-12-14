<script setup lang="ts">
  import { computed, ref } from 'vue'
  import { useRoute } from 'vue-router'
  import HrPageHeader from '../modules/hr-page-header.vue'
  import HrAccessBoundary from '../modules/hr-access-boundary.vue'
  import HrTimeSettings from '../modules/hr-time-settings.vue'
  import HrCalendar from '../modules/hr-calendar.vue'
  import HrExpectedWorkdays from '../modules/hr-expected-workdays.vue'
  defineOptions({ name: 'HrWorkdays' })
  const route = useRoute()
  const tab = ref(
    route.query.employee
      ? 'expected'
      : route.name === 'HrCalendar'
        ? 'calendar'
        : route.name === 'HrWorkdays'
          ? 'expected'
          : 'time'
  )
  const title = computed(() => String(route.meta.title || '出勤管理'))
</script>
<template>
  <div class="hr-page"
    ><HrPageHeader :title="title" /><HrAccessBoundary>
      <el-alert
        title="公司時區 Asia/Taipei。行事曆為自行建立的示範資料，未載入官方假日；跨日班次目前只提供預覽，不會產生月結資料。"
        type="info"
        :closable="false"
        class="mb-5" />
      <ElCard class="panel"
        ><el-tabs v-model="tab"
          ><el-tab-pane name="time" label="值班時間" /><el-tab-pane
            name="week"
            label="固定工作日" /><el-tab-pane name="calendar" label="公司行事曆" /><el-tab-pane
            name="expected"
            label="應出勤日"
        /></el-tabs>
        <HrTimeSettings v-if="tab === 'time' || tab === 'week'" :key="tab" :initial-tab="tab" />
        <HrCalendar v-else-if="tab === 'calendar'" />
        <HrExpectedWorkdays
          v-else
          :initial-employee="String(route.query.employee || '')"
        /> </ElCard></HrAccessBoundary
  ></div>
</template>
<style lang="scss" scoped>
  @use '../style';
</style>
