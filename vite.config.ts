import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    // em desenvolvimento o servidor online roda à parte (npm run server)
    proxy: { '/ws': { target: 'ws://localhost:8787', ws: true } },
  },
});
