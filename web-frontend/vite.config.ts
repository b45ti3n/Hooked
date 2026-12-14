/// <reference types="vitest/config" />
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

// The repository's root .env, shared with Docker Compose and the server. Only its
// VITE_* variables reach the bundle; the others (WEB_PORT) are read here only.
// Absent in Docker, where VITE_API_BASE_URL comes as a build argument.
const envDir = fileURLToPath(new URL('..', import.meta.url));

export default defineConfig(({ mode }) => {
  const port = Number(loadEnv(mode, envDir, '').WEB_PORT) || 8081;
  return {
    envDir,
    plugins: [
      tanstackRouter({
        target: 'react',
        autoCodeSplitting: true,
        routeFileIgnorePattern: '\\.test\\.tsx?$',
      }),
      react(),
      tailwindcss(),
    ],
    server: { port },
    preview: { port },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
    },
  };
});
