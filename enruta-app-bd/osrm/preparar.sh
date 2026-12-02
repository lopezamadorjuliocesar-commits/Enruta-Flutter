#!/usr/bin/env bash
# Prepara los datos viales de México para el servidor OSRM local (perfil auto: respeta calles de un solo sentido).
# Requiere Docker, ~1 GB de descarga y varios GB de RAM durante la extracción (tarda varios minutos).
set -euo pipefail
cd "$(dirname "$0")"
IMG=ghcr.io/project-osrm/osrm-backend:latest
[ -f mexico-latest.osm.pbf ] || curl -L -o mexico-latest.osm.pbf https://download.geofabrik.de/north-america/mexico-latest.osm.pbf
docker run --rm -t -v "$PWD:/data" "$IMG" osrm-extract -p /opt/car.lua /data/mexico-latest.osm.pbf
docker run --rm -t -v "$PWD:/data" "$IMG" osrm-partition /data/mexico-latest.osrm
docker run --rm -t -v "$PWD:/data" "$IMG" osrm-customize /data/mexico-latest.osrm
echo "Listo. Ahora: docker compose --profile osrm up -d   y en backend/.env: OSRM_URL=http://localhost:5000"
