import 'package:sqflite/sqflite.dart';

import '../../services/server_pull_service.dart';
import '../db/app_database.dart';

class PullApplied {
  const PullApplied({this.products = 0, this.clients = 0, this.skipped = 0});
  final int products, clients, skipped;
  String get summary => '$products producto(s) y $clients cliente(s) actualizados${skipped > 0 ? ' · $skipped omitido(s) por conflicto con datos locales' : ''}.';
}

/// Escribe en SQLite lo descargado del servidor. Usa los ids del servidor como id local (así las operaciones
/// futuras hacia la API hablan de las mismas entidades). Es idempotente: repetir la descarga no duplica nada.
class PullRepository {
  PullRepository(this._d);
  final AppDatabase _d;
  static const cursorKey = 'remote.pull_cursor';

  Future<String?> cursor() => _d.getSetting(cursorKey);

  Future<PullApplied> apply(String companyId, PullResult r) async {
    var products = 0, clients = 0, skipped = 0;
    await _d.tx((t) async {
      for (final p in r.products) {
        try {
          // El servidor no maneja código de barras: se usa un EAN sintético estable para no chocar con los EAN reales.
          final n = await t.update('products', {'sku': p.sku, 'name': p.name, 'presentation': p.presentation, 'category': p.category, 'price_cents': p.priceCents, 'active': p.active ? 1 : 0},
              where: 'id = ? AND company_id = ?', whereArgs: [p.id, companyId]);
          if (n == 0) {
            await t.insert('products', {'id': p.id, 'company_id': companyId, 'sku': p.sku, 'name': p.name, 'presentation': p.presentation, 'category': p.category, 'ean': 'SRV-${p.sku}', 'price_cents': p.priceCents, 'active': p.active ? 1 : 0});
          }
          products++;
        } on DatabaseException {
          skipped++; // SKU/EAN ya existe como dato local con otro id.
        }
      }
      for (final c in r.clients) {
        if (!c.active) continue; // los clientes locales no tienen estado: un cliente dado de baja no se descarga ni se toca.
        final code = (c.code != null && c.code!.isNotEmpty) ? c.code! : 'SRV-${c.id.substring(0, 8)}';
        try {
          final n = await t.update('customers', {'code': code, 'name': c.name, 'phone': c.phone}, where: 'id = ? AND company_id = ?', whereArgs: [c.id, companyId]);
          if (n == 0) await t.insert('customers', {'id': c.id, 'company_id': companyId, 'code': code, 'name': c.name, 'phone': c.phone});
          clients++;
        } on DatabaseException {
          skipped++;
        }
      }
      await _d.setSetting(cursorKey, r.serverTime.isEmpty ? null : r.serverTime, t);
    });
    return PullApplied(products: products, clients: clients, skipped: skipped);
  }
}
