import 'dart:async';
import 'dart:io';

/// Describe un fallo de red con el MOTIVO EXACTO (qué servidor, qué falló y qué hacer), en lugar de un genérico «sin conexión».
String describeNetworkError(Object e, Uri uri) {
  final host = uri.host.isEmpty ? uri.toString() : uri.host;
  if (e is TimeoutException) {
    return 'El servidor $host no respondió a tiempo. Revisa tu conexión a Internet o que el servidor esté encendido.';
  }
  if (e is HandshakeException || e is TlsException) {
    return 'No se pudo abrir una conexión segura (HTTPS) con $host: ${_os(e)}. Verifica la fecha del teléfono y que la URL sea https://.';
  }
  if (e is SocketException) {
    final m = '${e.osError?.message ?? ''} ${e.message}'.toLowerCase();
    if (m.contains('failed host lookup') || m.contains('no address associated') || m.contains('nodename nor servname')) {
      return 'No se encontró el servidor $host (DNS). Si usas un túnel temporal (trycloudflare/ngrok) la URL cambió: toca «Servidor» y pega la nueva. Si no, revisa tu conexión a Internet.';
    }
    if (m.contains('refused')) {
      return 'El servidor $host${uri.hasPort ? ':${uri.port}' : ''} rechazó la conexión: el backend no está encendido o el puerto es incorrecto.';
    }
    if (m.contains('unreachable') || m.contains('no route')) {
      return 'El teléfono no tiene salida a Internet (red inalcanzable). Revisa Wi-Fi o datos móviles.';
    }
    if (m.contains('timed out') || m.contains('timeout')) {
      return 'La conexión con $host agotó el tiempo de espera. Revisa tu señal o el servidor.';
    }
    return 'No se pudo conectar con $host: ${e.osError?.message ?? e.message}.';
  }
  if (e is HttpException) return 'Error HTTP con $host: ${e.message}.';
  return 'Error de red con $host: $e';
}

String _os(Object e) => e is TlsException ? (e.osError?.message ?? e.message) : (e is HandshakeException ? e.message : '$e');

/// Mensaje claro para una respuesta HTTP inesperada (sin JSON de EnRuta: páginas de error de un túnel o proxy, 404 de otra web…).
String describeHttpStatus(int status, String host, {String? serverMessage}) {
  if (serverMessage != null && serverMessage.isNotEmpty) return serverMessage;
  if (status == 404) return 'El servidor $host respondió 404: esa dirección no es el backend de EnRuta (revisa que apunte a la API, no a la web).';
  if (status == 502 || status == 503 || status == 504 || status == 530 || status == 1033) {
    return 'El servidor o túnel $host no está disponible (HTTP $status). Si es un túnel temporal, vuelve a generarlo y actualiza la URL.';
  }
  if (status >= 500) return 'El servidor $host falló (HTTP $status). Inténtalo de nuevo en un momento.';
  return 'El servidor $host respondió HTTP $status.';
}
