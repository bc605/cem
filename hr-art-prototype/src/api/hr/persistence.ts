import { ref } from 'vue'
import { migrateHrState } from './migration'
import type { HrState } from '@/types/hr'
export const hrLoadError = ref('')
export const hrMigrationPending = ref(false)
export function assertHrLoaded() {
  if (hrLoadError.value) throw Error(hrLoadError.value)
}
export const hrSerializer = {
  serialize(value: unknown) {
    assertHrLoaded()
    return JSON.stringify(value)
  },
  deserialize(value: string) {
    hrMigrationPending.value = false
    try {
      const parsed = JSON.parse(value) as { state: HrState }
      const oldVersion = parsed.state?.schemaVersion
      const before = JSON.stringify(parsed.state)
      parsed.state = migrateHrState(parsed.state)
      hrMigrationPending.value = oldVersion !== 7 || before !== JSON.stringify(parsed.state)
      hrLoadError.value = ''
      return parsed
    } catch (e) {
      hrLoadError.value = `資料載入失敗：${(e as Error).message}。既存本機資料未覆寫；請修復來源後重新載入。`
      throw Error(hrLoadError.value)
    }
  }
}
