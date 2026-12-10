// O worker do robô no build da Cassette (cassette.gg; ver ai-worker.ts): o Worker deles é um blob que busca a URL do
// worker, e isso falha no host de lá. Então o worker vai embutido no JS.
export { default } from './ai.worker?worker&inline';
