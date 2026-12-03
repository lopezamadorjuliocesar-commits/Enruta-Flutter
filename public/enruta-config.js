// Configuración PÚBLICA de la web en tiempo de ejecución (se carga antes que Angular; no requiere recompilar).
// Sin claves ni secretos: solo la URL pública de la API.
//   apiUrl: ''  → la API vive en el mismo dominio que la web (/api; en desarrollo, el proxy de `ng serve`, ver proxy.conf.js).
//   apiUrl: 'https://api.tu-dominio.com' → API pública en otro dominio (Render, túnel, Codespaces público…). Con o sin el sufijo /api.
// En el despliegue puedes reemplazar este archivo (o generarlo con tu variable PUBLIC_API_URL) sin tocar el código.
window.ENRUTA_CONFIG = { apiUrl: '' };
