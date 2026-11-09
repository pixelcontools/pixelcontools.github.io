import { defineConfig, Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// In dev mode, Vite's SPA fallback intercepts /help/ before the public-dir
// static file server can handle it.  This middleware runs first and serves
// public/help/index.html directly.
const serveHelpPage: Plugin = {
  name: 'serve-help-page',
  configureServer(server) {
    server.middlewares.use('/help/', (_req, res) => {
      res.setHeader('Content-Type', 'text/html; charset=utf-8')
      res.end(readFileSync(resolve(__dirname, 'public/help/index.html')))
    })
  },
}

// @imgly/background-removal imports onnxruntime-web and then points
// ort.env.wasm.wasmPaths at the WASM it downloads from the IMG.LY CDN. The
// package's default "bundle" builds reference the ~23 MB .wasm via
// import.meta.url, which would copy it into docs/. Alias to the slim builds
// that load WASM only from wasmPaths. (Marking onnxruntime as external instead
// leaves a bare `import("onnxruntime-web")` in the bundle, which no browser
// can resolve — that broke AI removal in production.)
const ortDist = (file: string) => resolve(__dirname, 'node_modules/onnxruntime-web/dist', file)

// https://vitejs.dev/config/
export default defineConfig({
  base: '/',
  plugins: [react(), serveHelpPage],
  resolve: {
    alias: [
      { find: /^onnxruntime-web$/, replacement: ortDist('ort.min.mjs') },
      { find: /^onnxruntime-web\/webgpu$/, replacement: ortDist('ort.webgpu.min.mjs') },
    ],
  },
  server: {
    port: 5173,
    strictPort: false,
  },
  preview: {
    // Allow previews through tunnels (e.g. *.trycloudflare.com) for phone testing.
    allowedHosts: true,
  },
  build: {
    outDir: 'docs',
    sourcemap: true,
  },
})
