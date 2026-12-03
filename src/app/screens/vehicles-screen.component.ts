import { ChangeDetectionStrategy, Component, Input, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { EnrutaState } from '../core/enruta-state.service';
import { ApiDriver, ApiError, ApiService, ApiVehicle, VehicleStatus } from '../core/api.service';
import { makeReactive } from '../core/reactive';

interface VehicleForm {
  plate: string; brand: string; model: string; year: string; kind: string; capacity_kg: string; capacity_m3: string; economic_number: string;
  driver_id: string; status: VehicleStatus; description: string;
}
const emptyForm = (): VehicleForm => ({ plate: '', brand: '', model: '', year: '', kind: 'Camioneta', capacity_kg: '', capacity_m3: '', economic_number: '', driver_id: '', status: 'Activo', description: '' });

/** Vehículos de la empresa: ficha completa, conductor asignado y dispositivo vinculado. Se refleja en Firestore (empresas/{id}/vehiculos). */
@Component({
  selector: 'app-vehicles-screen',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule],
  templateUrl: './vehicles-screen.component.html',
})
export class VehiclesScreenComponent implements OnInit {
  @Input({ required: true }) app!: EnrutaState;
  private readonly api = inject(ApiService);

  readonly statuses: VehicleStatus[] = ['Activo', 'En ruta', 'Mantenimiento', 'Inactivo'];
  readonly kinds = ['Camioneta', 'Camión', 'Motocicleta', 'Automóvil', 'Remolque', 'Otro'];
  vehicles: ApiVehicle[] = []; drivers: ApiDriver[] = [];
  loading = true; loadError = ''; search = ''; statusFilter = 'Todos';
  selected: ApiVehicle | null = null;
  dialogOpen = false; editingId: string | null = null; form: VehicleForm = emptyForm(); saving = false;

  constructor() { makeReactive(this, ['vehicles', 'drivers', 'loading', 'loadError', 'search', 'statusFilter', 'selected', 'dialogOpen', 'editingId', 'form', 'saving']); }
  ngOnInit(): void { void this.load(); }

  get filtered(): ApiVehicle[] {
    const q = this.search.trim().toLowerCase();
    return this.vehicles.filter((v) => (this.statusFilter === 'Todos' || v.status === this.statusFilter)
      && (!q || [v.plate, v.brand, v.model, v.economic_number, v.effective_driver_name, v.device_alias].some((x) => (x ?? '').toLowerCase().includes(q))));
  }
  statusClass(s?: string): string { return s === 'En ruta' ? 'status-green' : s === 'Mantenimiento' ? 'status-reparacion' : s === 'Inactivo' ? 'status-inactivo' : 'status-green'; }
  title(v: ApiVehicle): string { return [v.brand, v.model].filter(Boolean).join(' ') || 'Sin marca ni modelo'; }
  capacity(v: ApiVehicle): string { return [v.capacity_kg ? `${v.capacity_kg} kg` : '', v.capacity_m3 ? `${v.capacity_m3} m³` : ''].filter(Boolean).join(' · ') || '—'; }

  private async guard<T>(job: () => Promise<T>): Promise<T | undefined> {
    try { return await job(); } catch (e) { this.app.fail(e instanceof ApiError ? e.message : 'Ocurrió un error inesperado.'); return undefined; }
  }

  async load(): Promise<void> {
    this.loading = true; this.loadError = '';
    try {
      const [vehicles, drivers] = await Promise.all([this.api.vehicles(), this.api.drivers()]);
      this.vehicles = vehicles; this.drivers = drivers;
      if (this.selected) this.selected = vehicles.find((v) => v.id === this.selected?.id) ?? null;
    } catch (e) { this.loadError = e instanceof ApiError ? e.message : 'No se pudieron cargar los vehículos.'; }
    finally { this.loading = false; }
  }

  select(v: ApiVehicle): void { this.selected = v; }
  openCreate(): void { this.editingId = null; this.form = emptyForm(); this.dialogOpen = true; }
  openEdit(v: ApiVehicle): void {
    this.editingId = v.id; this.dialogOpen = true;
    this.form = { plate: v.plate, brand: v.brand ?? '', model: v.model ?? '', year: v.year ? String(v.year) : '', kind: v.kind ?? 'Camioneta', capacity_kg: v.capacity_kg != null ? String(v.capacity_kg) : '',
      capacity_m3: v.capacity_m3 != null ? String(v.capacity_m3) : '', economic_number: v.economic_number ?? '', driver_id: v.driver_id ?? '', status: v.status ?? 'Activo', description: v.description ?? '' };
  }
  closeDialog(): void { this.dialogOpen = false; }

  private validate(f: VehicleForm): string {
    if (!f.plate.trim()) return 'Escribe la placa del vehículo.';
    const year = f.year.trim(); if (year && (!/^\d{4}$/.test(year) || +year < 1950 || +year > new Date().getFullYear() + 1)) return 'El año no es válido.';
    for (const [label, v] of [['La capacidad en kg', f.capacity_kg], ['La capacidad en m³', f.capacity_m3]] as const) if (v.trim() && (!Number.isFinite(+v) || +v < 0)) return `${label} no es válida.`;
    return '';
  }

  async save(): Promise<void> {
    const f = this.form; const invalid = this.validate(f);
    if (invalid) { this.app.fail(invalid); return; }
    this.saving = true;
    const body = { plate: f.plate.trim(), brand: f.brand.trim() || null, model: f.model.trim() || null, year: f.year.trim() ? +f.year : null, kind: f.kind || null,
      capacity_kg: f.capacity_kg.trim() ? +f.capacity_kg : null, capacity_m3: f.capacity_m3.trim() ? +f.capacity_m3 : null, economic_number: f.economic_number.trim() || null,
      driver_id: f.driver_id || null, status: f.status, description: f.description.trim() || null } as unknown as Partial<ApiVehicle>;
    const saved = await this.guard(() => (this.editingId ? this.api.updateVehicle(this.editingId, body) : this.api.createVehicle(body)));
    this.saving = false;
    if (!saved) return;
    const wasEdit = !!this.editingId;
    this.vehicles = (wasEdit ? this.vehicles.map((v) => (v.id === saved.id ? saved : v)) : [...this.vehicles, saved]).sort((a, b) => a.plate.localeCompare(b.plate));
    this.selected = saved; this.dialogOpen = false;
    this.app.showToast(wasEdit ? 'Vehículo actualizado.' : 'Vehículo agregado.');
  }

  async remove(v: ApiVehicle): Promise<void> {
    if (!confirm(`¿Eliminar el vehículo ${v.plate}? Los dispositivos que lo usan quedarán sin vehículo.`)) return;
    const ok = await this.guard(async () => { await this.api.deleteVehicle(v.id); return true; });
    if (!ok) return;
    this.vehicles = this.vehicles.filter((x) => x.id !== v.id); if (this.selected?.id === v.id) this.selected = null;
    this.app.showToast('Vehículo eliminado.');
  }
}
