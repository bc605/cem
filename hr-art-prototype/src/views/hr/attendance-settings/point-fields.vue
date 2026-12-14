<script setup lang="ts">
  import { computed, ref } from 'vue'
  import { methodNames, type Point } from '@/api/hr/attendance-settings'
  const props = defineProps<{ draft: Point }>()
  type Method = Point['methods'][number]
  const tab = ref<Method>(props.draft.methods[0] ?? 'gps')
  function toggle(method: Method, enabled: boolean) {
    props.draft.methods = enabled
      ? [...new Set([...props.draft.methods, method])]
      : props.draft.methods.filter((m) => m !== method)
  }
  function adjust(
    event: WheelEvent,
    key: 'latitude' | 'longitude' | 'radius',
    min: number,
    max: number,
    step: number
  ) {
    const input = event.target
    if (
      !(input instanceof HTMLInputElement) ||
      document.activeElement !== input ||
      input.disabled ||
      input.readOnly ||
      !event.deltaY
    )
      return
    event.preventDefault()
    const value = (props.draft[key] ?? 0) - Math.sign(event.deltaY) * step
    props.draft[key] = Number(Math.max(min, Math.min(max, value)).toFixed(6))
  }
  const textList = (key: 'networks' | 'ssids') =>
    computed({
      get: () => props.draft[key].join('\n'),
      set: (v: string) => {
        props.draft[key] = v.split('\n')
      }
    })
  const networks = textList('networks'),
    ssids = textList('ssids')
  const scale = computed(() => {
    const r = props.draft.radius || 1
    return Math.pow(10, Math.ceil(Math.log10(Math.max(100, r))))
  })
</script>
<template>
  <el-tabs v-model="tab"
    ><el-tab-pane v-for="(label, key) in methodNames" :key="key" :name="key"
      ><template #label
        ><span>{{ label }}</span
        ><span v-if="draft.methods.includes(key)" class="enabled" aria-label="已啟用"
          >已啟用</span
        ></template
      >
      <el-form-item
        ><el-checkbox :model-value="draft.methods.includes(key)" @change="(on) => toggle(key, !!on)"
          >啟用{{ label }}打卡</el-checkbox
        ></el-form-item
      >
      <div class="gps-layout" v-if="key === 'gps'"
        ><div class="coords">
          <el-form-item label="緯度"
            ><el-input-number
              v-model="draft.latitude"
              @wheel="adjust($event, 'latitude', -90, 90, 0.0001)"
              controls-position="right"
              :step="0.0001"
              :precision="6"
              :min="-90"
              :max="90"
          /></el-form-item>
          <el-form-item label="經度"
            ><el-input-number
              v-model="draft.longitude"
              @wheel="adjust($event, 'longitude', -180, 180, 0.0001)"
              controls-position="right"
              :step="0.0001"
              :precision="6"
              :min="-180"
              :max="180"
          /></el-form-item>
          <el-form-item label="半徑（公尺）"
            ><el-input-number
              v-model="draft.radius"
              @wheel="adjust($event, 'radius', 1, 100000, 1)"
              controls-position="right"
              :min="1"
              :max="100000"
              :step="1" /></el-form-item
        ></div>
        <figure v-if="draft.radius" class="preview"
          ><div class="scale"
            ><i :style="{ width: (draft.radius / scale) * 100 + '%' }"></i><b /></div
          ><figcaption
            >打卡半徑 {{ draft.radius }} 公尺
            <small>外圈半徑 {{ scale.toLocaleString() }} 公尺</small></figcaption
          ></figure
        ></div
      >
      <el-form-item v-else-if="key === 'ip'" label="允許 IP 或網段（每行一筆）"
        ><el-input v-model="networks" type="textarea" :rows="3" placeholder="例如 192.0.2.0/24"
      /></el-form-item>
      <el-form-item v-else label="Wi-Fi 名稱 SSID（每行一筆）"
        ><el-input v-model="ssids" type="textarea" :rows="3"
      /></el-form-item> </el-tab-pane
  ></el-tabs>
</template>
<style scoped>
  .gps-layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 12px;
    align-items: center;
  }
  @media (max-width: 760px) {
    .gps-layout {
      grid-template-columns: 1fr;
    }
  }
  .coords {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
    gap: 12px;
  }
  .coords :deep(.el-input-number) {
    width: 100%;
  }
  .enabled {
    font-size: 12px;
    margin-left: 6px;
    color: var(--el-color-success);
  }
  .preview {
    display: flex;
    align-items: center;
    gap: 16px;
    margin: 0 0 16px;
    padding: 12px 16px;
    background: var(--el-fill-color-light);
    border-radius: 6px;
  }
  .scale {
    width: 46px;
    aspect-ratio: 1;
    border: 1px dashed var(--el-border-color-darker);
    border-radius: 50%;
    display: grid;
    place-items: center;
    position: relative;
  }
  .scale i {
    aspect-ratio: 1;
    border-radius: 50%;
    background: var(--el-color-primary-light-8);
    border: 1px solid var(--el-color-primary);
  }
  .scale b {
    position: absolute;
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: var(--el-color-primary);
  }
  figcaption small {
    display: block;
    color: var(--el-text-color-secondary);
  }
</style>
