import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function adminDevEntryPlugin(): Plugin {
  return {
    name: 'admin-dev-entry',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        if (req.url === '/' || req.url === '/index.html') {
          req.url = '/admin.html';
        }
        next();
      });
    }
  };
}

export default defineConfig({
  root: __dirname,
  cacheDir: path.resolve(__dirname, '../node_modules/.vite-admin'),
  plugins: [react(), adminDevEntryPlugin()],
  build: {
    outDir: path.resolve(__dirname, '../dist-admin'),
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      input: path.resolve(__dirname, 'admin.html')
    }
  },
  server: {
    port: 4174,
    host: '127.0.0.1',
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true
      },
      '/socket.io': {
        target: 'http://127.0.0.1:3001',
        ws: true
      }
    }
  }
});
