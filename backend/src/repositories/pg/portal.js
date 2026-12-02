'use strict';
// Repositorio del portal de negocios: solicitudes pendientes y el historial de visitas/entregas de un cliente.
module.exports = function portalRepos(conn) {
  const all = (sql, ...p) => conn.prepare(sql).all(...p);
  return {
    portal: {
      /** Negocios registrados por sí mismos que esperan aprobación, con su usuario. */
      async pending(companyId) {
        return all(`SELECT c.*, u.id AS user_id, u.email AS user_email, u.name AS user_name, ce.name AS center_name
                    FROM clients c JOIN users u ON u.client_id=c.id LEFT JOIN centers ce ON ce.id=c.center_id
                    WHERE c.company_id=? AND c.status='PENDING' ORDER BY c.created_at`, companyId);
      },
      /** Visitas del cliente con el resultado de la entrega (más recientes primero). */
      async visits(companyId, clientId, limit = 30) {
        return all(`SELECT v.id, v.status, v.arrived_at, v.closed_at, v.created_at, r.name AS route_name, r.day,
                           d.status AS delivery_status, d.total_cents, d.incident_reason,
                           (SELECT COALESCE(SUM(p.amount_cents),0) FROM payments p WHERE p.visit_id=v.id) AS paid_cents
                    FROM visits v JOIN routes r ON r.id=v.route_id LEFT JOIN deliveries d ON d.visit_id=v.id
                    WHERE v.company_id=? AND v.client_id=? ORDER BY COALESCE(v.closed_at, v.arrived_at, v.created_at) DESC LIMIT ?`, companyId, clientId, limit);
      },
      /** Paradas próximas: rutas publicadas o en ejecución que incluyen al cliente y aún no lo visitan. */
      async upcoming(companyId, clientId) {
        return all(`SELECT r.id, r.name, r.status, r.day FROM route_stops s JOIN routes r ON r.id=s.route_id
                    WHERE r.company_id=? AND s.client_id=? AND r.status IN ('PUBLISHED','IN_PROGRESS')
                      AND NOT EXISTS (SELECT 1 FROM visits v WHERE v.route_id=r.id AND v.client_id=s.client_id AND v.status<>'OPEN')
                    ORDER BY r.day NULLS LAST, r.created_at`, companyId, clientId);
      },
    },
  };
};
