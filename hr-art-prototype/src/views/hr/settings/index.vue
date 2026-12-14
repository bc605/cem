<script setup lang="ts">
  import HrGroups from '../modules/hr-groups.vue'
  import HrPageHeader from '../modules/hr-page-header.vue'
  import HrAccessBoundary from '../modules/hr-access-boundary.vue'
  import { useHrWorkspace } from '../composables/useHrWorkspace'
  import { Plus } from '@element-plus/icons-vue'
  import { useRoute } from 'vue-router'
  defineOptions({ name: 'HrSettings' })
  const route = useRoute()
  const {
    s,
    canPeople,
    view,
    kind,
    kinds,
    settingDialog,
    settingDraft,
    newSetting,
    saveSetting,
    disable,
    settingKindLabel,
    statusForSetting
  } = useHrWorkspace()
</script>
<template>
  <div class="hr-page"
    ><HrPageHeader :title="view"
      ><el-button type="primary" :icon="Plus" @click="newSetting()"
        >新增{{ settingKindLabel(kind) }}</el-button
      ></HrPageHeader
    ><HrAccessBoundary>
      <HrGroups v-if="canPeople && route.name === 'HrAttendanceGroups'" />
      <ElCard class="panel"
        ><el-tabs v-model="kind"
          ><el-tab-pane
            v-for="k in kinds"
            :key="k"
            :label="settingKindLabel(k)"
            :name="k" /></el-tabs
        ><el-alert
          title="共用設定的改版不會自動套用人員；既有版本唯讀，請複製新版本。"
          type="info"
          :closable="false"
        />
        <ArtTable
          height="auto"
          :show-table-header="false"
          :data="s.settings.filter((x) => x.kind === kind)"
          stripe
          ><el-table-column prop="name" label="設定名稱" min-width="190" /><el-table-column
            prop="version"
            label="版本"
            width="70"
          /><el-table-column prop="detail" label="規則摘要" min-width="230" /><el-table-column
            prop="from"
            label="生效日"
            width="120"
          /><el-table-column label="失效日" width="120"
            ><template #default="{ row }">{{ row.to || '未指定' }}</template></el-table-column
          ><el-table-column label="目前狀態" width="120"
            ><template #default="{ row }"
              ><el-tag :type="statusForSetting(row) === '有效' ? 'success' : 'warning'">{{
                (settingKindLabel, statusForSetting(row))
              }}</el-tag></template
            ></el-table-column
          ><el-table-column label="操作" width="180"
            ><template #default="{ row }"
              ><el-button link type="primary" @click="newSetting(row)">複製新版本</el-button
              ><el-button link :disabled="!row.active" @click="disable(row.id)"
                >停用</el-button
              ></template
            ></el-table-column
          ></ArtTable
        ></ElCard
      >
      <el-dialog
        v-model="settingDialog"
        :title="'建立' + settingKindLabel(kind)"
        width="500px"
        destroy-on-close
        ><el-form label-position="top"
          ><el-form-item label="名稱（必填）"><el-input v-model="settingDraft.name" /></el-form-item
          ><el-form-item label="規則摘要（必填）"
            ><el-input v-model="settingDraft.detail" type="textarea" :rows="3" /></el-form-item
          ><el-form-item label="生效日期（必填）"
            ><el-date-picker
              v-model="settingDraft.from"
              type="date"
              format="YYYY/MM/DD"
              value-format="YYYY-MM-DD"
              style="width: 100%" /></el-form-item
          ><el-form-item label="失效日（當日起不適用，空白無期限）"
            ><el-date-picker
              v-model="settingDraft.to"
              type="date"
              format="YYYY/MM/DD"
              value-format="YYYY-MM-DD"
              style="width: 100%" /></el-form-item
          ><p class="text-xs text-g-500">版本編號由同系列依序追加；不修改既有版本。</p></el-form
        ><template #footer
          ><el-button @click="settingDialog = false">取消</el-button
          ><el-button type="primary" @click="saveSetting">建立共用設定</el-button></template
        ></el-dialog
      >
    </HrAccessBoundary></div
  >
</template>
<style lang="scss" scoped>
  @use '../style';
</style>
