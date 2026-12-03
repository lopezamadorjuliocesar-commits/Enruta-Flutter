// Proxy de `ng serve` (solo desarrollo): reenvía /api a la API. Por omisión, la API local; para probar contra una API pública:
//   API_PROXY_TARGET=https://api.tu-dominio.com npm start
// En producción no se usa: la web llama a la API pública indicada en public/enruta-config.js.
const target = process.env.API_PROXY_TARGET || 'http://127.0.0.1:3000';
module.exports = { '/api': { target, secure: /^https:/i.test(target), changeOrigin: true } };
