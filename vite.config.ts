import vue from '@vitejs/plugin-vue';
import { defineConfig, loadEnv } from 'vite';
import { typstWasmCsp } from './scripts/typst-wasm-csp';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const backendProxy = {
    target: env.API_PROXY_TARGET || 'http://127.0.0.1:3000',
    // Keep the browser origin and host for the backend's OAuth checks.
    changeOrigin: false,
  };
  return {
    plugins: [vue(), typstWasmCsp()],
    worker: { plugins: () => [typstWasmCsp()] },
    optimizeDeps: {
      exclude: [
        '@myriaddreamin/typst.ts',
        '@myriaddreamin/typst-ts-web-compiler',
        '@myriaddreamin/typst-ts-renderer',
      ],
    },
    server: {
      host: 'localhost',
      port: 5173,
      strictPort: true,
      proxy: {
        '/api': backendProxy,
        '^/(mcp|oauth|\\.well-known)(/|\\?|$)': backendProxy,
      },
    },
  };
});
