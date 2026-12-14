import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'
import path from 'path'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'url'
import vueDevTools from 'vite-plugin-vue-devtools'
import viteCompression from 'vite-plugin-compression'
import Components from 'unplugin-vue-components/vite'
import AutoImport from 'unplugin-auto-import/vite'
import ElementPlus from 'unplugin-element-plus/vite'
import { ElementPlusResolver } from 'unplugin-vue-components/resolvers'
import tailwindcss from '@tailwindcss/vite'
// import { visualizer } from 'rollup-plugin-visualizer'

export default ({ mode }: { mode: string }) => {
  const root = process.cwd()
  const env = loadEnv(mode, root, '')
  const { VITE_VERSION, VITE_PORT, VITE_BASE_URL, VITE_API_URL, VITE_API_PROXY_URL } = env

  if (mode === 'production') {
    const url = new URL(VITE_API_URL || '', 'https://same-origin.invalid')
    const relative = /^\/(?!\/)/.test(VITE_API_URL) && !VITE_API_URL.includes('\\')
    if (
      (!relative && !/^https:\/\//i.test(VITE_API_URL)) ||
      /(^|\.)apifoxmock\.com$/i.test(url.hostname.replace(/\.$/, '')) ||
      url.search ||
      url.hash ||
      url.username ||
      url.password ||
      env.VITE_HR_MOCK === 'true' ||
      env.VITE_HR_BACKEND_CORE !== 'true'
    ) {
      throw new Error('正式建置需要同站路徑或 HTTPS API，並啟用 HR API、關閉模擬模式')
    }
  }

  console.log(`🚀 API_URL = ${VITE_API_URL}`)
  console.log(`🚀 VERSION = ${VITE_VERSION}`)

  return defineConfig({
    define: {
      __APP_VERSION__: JSON.stringify(VITE_VERSION)
    },
    base: VITE_BASE_URL,
    server: {
      port: Number(VITE_PORT),
      proxy: {
         ...(mode === 'employee' || mode === 'admin' ? {
          '/crm-backend': { target: 'http://127.0.0.1:5187', changeOrigin: true, rewrite: (url: string) => url.replace(/^\/crm-backend/, '') }
        } : {}),
        ...(mode === 'prototype'
          ? {
              '/crm-backend': {
                target: 'http://127.0.0.1:5187',
                changeOrigin: true,
                rewrite: (url: string) => url.replace(/^\/crm-backend/, '')
              },
              '/hr-backend': {
                target: 'http://127.0.0.1:5187',
                changeOrigin: true,
                rewrite: (url: string) => url.replace(/^\/hr-backend/, ''),
                configure: (proxy: {
                  on: (
                    event: string,
                    handler: (
                      request: { setHeader: (name: string, value: string) => void; removeHeader: (name: string) => void },
                      incoming: { socket: { remoteAddress?: string } }
                    ) => void
                  ) => void
                }) => {
                  proxy.on('proxyReq', (request, incoming) => {
                    request.setHeader(
                      'x-local-attendance-peer',
                      incoming.socket.remoteAddress || ''
                    )
                    if (env.VITE_HR_AUTH_MODE !== 'employee') {
                      request.removeHeader('cookie')
                      if (['127.0.0.1','::1','::ffff:127.0.0.1'].includes(incoming.socket.remoteAddress ?? '') && env.HR_DEV_API_TOKEN) request.setHeader('authorization', `Bearer ${env.HR_DEV_API_TOKEN}`)
                    }
                  })
                }
              }
            }
          : {}),
        '/api': {
          target: VITE_API_PROXY_URL,
          changeOrigin: true
        }
      },
      host: true
    },
    // 路径别名
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
        '@views': resolvePath('src/views'),
        '@imgs': resolvePath('src/assets/images'),
        '@icons': resolvePath('src/assets/icons'),
        '@utils': resolvePath('src/utils'),
        '@stores': resolvePath('src/store'),
        '@styles': resolvePath('src/assets/styles')
      }
    },
    build: {
      target: 'es2015',
      outDir: 'dist',
      chunkSizeWarningLimit: 2000,
      minify: 'terser',
      terserOptions: {
        compress: {
          // 生产环境去除 console
          drop_console: true,
          // 生产环境去除 debugger
          drop_debugger: true
        }
      },
      dynamicImportVarsOptions: {
        warnOnError: true,
        exclude: [],
        include: ['src/views/**/*.vue']
      }
    },
    plugins: [
      mode === 'admin' && {
        name: 'local-admin-prefill',
        apply: 'serve' as const,
        configureServer(server) {
          // Only the loopback dev server and its own login form may request the demo preset.
          server.middlewares.use('/__local/admin-preset', async (req, res) => {
            res.setHeader('Cache-Control', 'no-store')
            if (
              server.config.server.host !== '127.0.0.1' ||
              req.socket.remoteAddress !== '127.0.0.1' ||
              req.headers.host !== '127.0.0.1:5189' ||
              req.headers.origin !== 'http://127.0.0.1:5189' ||
              req.headers['sec-fetch-site'] !== 'same-origin' ||
              req.method !== 'POST' || req.headers['x-local-preset'] !== '1'
            ) {
              res.writeHead(403).end()
              return
            }
            const login = env.LOCAL_ADMIN_PRESET ?? 'local.demo'
            let password: string | undefined
            if (login === 'local.super') {
              // Reuse the owner-only development credential. Never copy it into Vite env or bundles.
              const filename = path.resolve(root, '../backend/.data/local-super-login/login.txt')
              const contents = await readFile(filename, 'utf8').catch(() => '')
              password = /^帳號 local\.super\r?\n初始密碼 ([^\r\n]{12,128})\r?$/m.exec(contents)?.[1]
            } else if (login === 'local.demo') {
              password = env.LOCAL_DEMO_PASSWORD
            }
            if (!password) {
              res.writeHead(204).end()
              return
            }
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ login, password }))
          })
        }
      },
      vue(),
      tailwindcss(),
      // 自动按需导入 API
      AutoImport({
        imports: ['vue', 'vue-router', 'pinia', '@vueuse/core'],
        dts: 'src/types/import/auto-imports.d.ts',
        resolvers: [ElementPlusResolver()],
        eslintrc: {
          enabled: true,
          filepath: './.auto-import.json',
          globalsPropValue: true
        }
      }),
      // 自动按需导入组件
      Components({
        dts: 'src/types/import/components.d.ts',
        resolvers: [ElementPlusResolver()]
      }),
      // 按需定制主题配置
      ElementPlus({
        useSource: true
      }),
      // 压缩
      viteCompression({
        verbose: false, // 是否在控制台输出压缩结果
        disable: false, // 是否禁用
        algorithm: 'gzip', // 压缩算法
        ext: '.gz', // 压缩后的文件名后缀
        threshold: 10240, // 只有大小大于该值的资源会被处理 10240B = 10KB
        deleteOriginFile: false // 压缩后是否删除原文件
      }),
      vueDevTools()
      // 打包分析
      // visualizer({
      //   open: true,
      //   gzipSize: true,
      //   brotliSize: true,
      //   filename: 'dist/stats.html' // 分析图生成的文件名及路径
      // }),
    ],
    // 依赖预构建：避免运行时重复请求与转换，提升首次加载速度
    optimizeDeps: {
      include: [
        'echarts/core',
        'echarts/charts',
        'echarts/components',
        'echarts/renderers',
        'xlsx',
        'xgplayer',
        'crypto-js',
        'file-saver',
        'vue-img-cutter',
        'element-plus/es',
        'element-plus/es/components/*/style/css',
        'element-plus/es/components/*/style/index'
      ]
    },
    css: {
      preprocessorOptions: {
        // sass variable and mixin
        scss: {
          additionalData: `
            @use "@styles/core/el-light.scss" as *; 
            @use "@styles/core/mixin.scss" as *;
          `
        }
      },
      postcss: {
        plugins: [
          {
            postcssPlugin: 'internal:charset-removal',
            AtRule: {
              charset: (atRule) => {
                if (atRule.name === 'charset') {
                  atRule.remove()
                }
              }
            }
          }
        ]
      }
    }
  })
}

function resolvePath(paths: string) {
  return path.resolve(__dirname, paths)
}
