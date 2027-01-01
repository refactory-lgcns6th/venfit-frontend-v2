import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  // 작은 글꼴 조각이 data: 주소로 바뀌면 보안 헤더(CSP)에 막힘
  build: { assetsInlineLimit: 0 },
  // 배포에서는 ALB가 /api를 백엔드로 보냄. 로컬에서만 개발 서버가 대신함
  server: { proxy: { '/api': process.env.BACKEND_URL ?? 'http://localhost:8080' } },
})
