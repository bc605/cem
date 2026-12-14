// 與正式後台路由使用同一個入口判斷，避免共用元件初始化時載入 API 與路由。
export const adminMode =
  import.meta.env.MODE === 'admin' || (import.meta.env.PROD && import.meta.env.MODE !== 'employee')
