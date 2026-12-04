'use strict';
// URLs públicas efectivas para el QR de vinculación. El teléfono necesita una URL HTTPS alcanzable desde cualquier red:
//  1) PUBLIC_API_URL / PUBLIC_WEB_URL si son HTTPS y no son locales;
//  2) si no (p. ej. el backend arrancó sin configurarlas o con el valor local por omisión), la URL HTTPS con la que llegó ESTA petición
//     (X-Forwarded-Proto/Host del túnel o de Codespaces; el panel web se deduce de su Origin/Referer);
//  3) en último caso, el valor configurado (el panel muestra entonces el aviso de que no es pública).
const { isLoopbackUrl, originOf } = require('../config');

const isPublicHttps = (u) => typeof u === 'string' && /^https:\/\//i.test(u) && !isLoopbackUrl(u);
const forwarded = (v) => String(v || '').split(',')[0].trim();

function requestOrigin(req) {
  const host = forwarded(req?.get?.('x-forwarded-host')) || req?.get?.('host');
  if (!host) return '';
  const proto = forwarded(req.get('x-forwarded-proto')) || req.protocol || 'http';
  return originOf(`${proto}://${host}`);
}

function effectivePublicUrls(config, req) {
  let apiUrl = config.publicApiUrl;
  if (!isPublicHttps(apiUrl)) { const o = requestOrigin(req); if (isPublicHttps(o)) apiUrl = o; }
  let webUrl = config.publicWebUrl;
  if (!isPublicHttps(webUrl)) {
    const o = originOf(req?.get?.('origin') || req?.get?.('referer') || '');
    if (isPublicHttps(o)) webUrl = o;
    else if (isPublicHttps(apiUrl) && !webUrl) webUrl = apiUrl;
  }
  return { apiUrl: String(apiUrl || '').replace(/\/+$/, ''), webUrl: String(webUrl || '').replace(/\/+$/, '') };
}
module.exports = { effectivePublicUrls, isPublicHttps };
