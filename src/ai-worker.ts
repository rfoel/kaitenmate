// O worker do robô. No build da Cassette o vite.config.ts troca este arquivo pelo ai-worker.cassette.ts: lá o worker
// vem embutido no JS, porque o Worker do frame deles não busca o arquivo do worker.
export { default } from './ai.worker?worker';
