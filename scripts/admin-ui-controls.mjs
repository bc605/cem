import assert from 'node:assert/strict'

export async function chooseAdminOption(page, scope, name, label) {
  const combo = scope.getByRole('combobox', { name, exact: true })
  await combo.press('ArrowDown')
  await page.getByRole('option', { name: label, exact: true }).click()
  await page.getByRole('option', { name: label, exact: true }).waitFor({ state: 'hidden' })
}

export async function fillAdminDate(scope, name, value) {
  const field = scope.getByLabel(name, { exact: true })
  await field.fill(value)
  await field.press('Enter')
  await field.blur()
  assert.equal(await field.inputValue(), value)
}

export async function checkAdminControls(page, title) {
  const path = new URL(page.url()).hash.slice(1).split('?')[0]
  const current = page.locator(`.admin-page[data-page="${path}"]`)
  await current.waitFor()
  await page.getByRole('button', { name: '搜尋頁面', exact: true }).waitFor()
  await page.getByRole('button', { name: '版面設定', exact: true }).waitFor()
  await page.locator('#app-header [aria-current="page"]').filter({ hasText: title }).waitFor()
  const content = title === '組織架構圖' ? '.org-node, .el-empty'
    : title === '人事儀表板' ? '.metric.art-card'
    : title === '帳戶與收付款' ? '.art-table, .el-empty'
    : '.art-table'
  await current.locator(content).filter({ visible: true }).first().waitFor()
  const controls = await current.evaluate(root => ({
    raw: [...root.querySelectorAll('select, textarea, input:not([type=hidden])')]
      .filter(el => !el.closest('.el-select, .el-input, .el-textarea, .el-checkbox, .el-radio, .el-radio-button, .el-checkbox-button, .el-switch, .el-upload, .el-slider, .el-date-editor, .el-color-picker, .el-time-panel, .el-picker-panel, .el-input-number'))
      .map(el => el.tagName + ':' + el.type),
    unwrapped: [...root.querySelectorAll('.el-table')].filter(el => !el.closest('.art-table')).length,
    collapsed: [...root.querySelectorAll('.admin-query .el-select__selection')]
      .filter(el => el.getClientRects().length > 0 && el.clientWidth < 80).length,
    overflow: document.documentElement.scrollWidth - innerWidth
  }))
  assert.deepEqual(controls.raw, [], title + ' 仍有未套用元件的表單欄位')
  assert.equal(controls.unwrapped, 0, title + ' 未使用 ArtTable')
  assert.equal(controls.collapsed, 0, title + ' 查詢選單沒有保留足夠的文字寬度')
  assert.ok(controls.overflow <= 1, title + ' 超出視窗')
}
