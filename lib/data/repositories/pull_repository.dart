import 'dart:convert';

import 'package:sqflite/sqflite.dart';

import '../../services/server_pull_service.dart';
import '../db/app_database.dart';

/// Vehículo asignado al conductor (placa, marca, modelo, año, tipo, número económico y capacidad).
class AssignedVehicle {
  const AssignedVehicle({required this.plate, this.brand, this.model, this.year, this.kind, this.economicNumber, this.capacityKg, this.capacityM3, this.status, this.driver});
  final String plate;
  final String? brand, model, kind, economicNumber, status, driver;
  final int? year;
  final double? capacityKg, capacityM3;
  String get title => [brand, model].where((e) => e != null && e.isNotEmpty).join(' ');
  String get capacity => [if (capacityKg != null) '${capacityKg!.toStringAsFixed(capacityKg! % 1 == 0 ? 0 : 1)} kg', if (capacityM3 != null) '${capacityM3!.toStringAsFixed(capacityM3! % 1 == 0 ? 0 : 1)} m³'].join(' · ');
  factory AssignedVehicle.fromJson(Map j) => AssignedVehicle(
        plate: j['plate'] as String? ?? '', brand: j['brand'] as String?, model: j['model'] as String?, year: (j['year'] as num?)?.toInt(), kind: j['kind'] as String?,
        economicNumber: j['economicNumber'] as String?, capacityKg: (j['capacityKg'] as num?)?.toDouble(), capacityM3: (j['capacityM3'] as num?)?.toDouble(), status: j['status'] as String?, driver: j['driver'] as String?);
}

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
  static const vehicleKey = 'remote.vehicle';
  static const routesKey = 'remote.routes', inventoryKey = 'remote.inventory', catalogKey = 'remote.catalog';

  /// Copia local de la última descarga (rutas / inventario / catálogo) como JSON; null si nunca se descargó.
  Future<List<Object?>?> cached(String key) async {
    final raw = await _d.getSetting(key);
    if (raw == null) return null;
    try {
      final j = jsonDecode(raw);
      return j is List ? j : null;
    } on FormatException {
      return null;
    }
  }

  /// Vehículo asignado, tal como lo entregó el servidor en la última descarga.
  Future<AssignedVehicle?> vehicle() async {
    final raw = await _d.getSetting(vehicleKey);
    if (raw == null) return null;
    try {
      return AssignedVehicle.fromJson(jsonDecode(raw) as Map);
    } on Object {
      return null;
    }
  }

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
      // Ficha del vehículo asignado (en cada descarga, completa o no: es un solo registro).
      await _d.setSetting(vehicleKey, r.vehicle == null ? null : jsonEncode(r.vehicle), t);
      // Lo operativo del conductor se guarda en SQLite como copia local: la jornada se puede consultar aunque falle la red.
      if (r.routes != null) await _d.setSetting(routesKey, jsonEncode(r.routes), t);
      if (r.inventory != null) await _d.setSetting(inventoryKey, jsonEncode(r.inventory), t);
      if (r.catalog != null) await _d.setSetting(catalogKey, jsonEncode(r.catalog), t);
    });
    return PullApplied(products: products, clients: clients, skipped: skipped);
  }
}
