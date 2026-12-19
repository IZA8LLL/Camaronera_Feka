import { ChangeDetectionStrategy, Component, OnInit, computed, signal } from '@angular/core';
import { apiFetch } from '../../../services/api.service';
import { showToast } from '../../../core/toast';
import { RetryKey, retryHeaders } from '../../../shared/form-helpers';

interface Usuario {
  id: string; nombre: string; email: string; activo: boolean; propio: boolean;
  rol_ids: string[]; granja_ids: string[]; piscina_ids: string[]; ultimo_acceso: string | null;
}
interface Opciones {
  roles: { id: string; codigo: string; nombre: string }[];
  granjas: { id: string; nombre: string }[];
  piscinas: { id: string; codigo: string; granja_id: string }[];
}
type Edicion = { modo: 'alta' } | { modo: 'editar'; usuario: Usuario } | { modo: 'contrasena'; usuario: Usuario };

const MINIMO = 14;
const mensaje = (error: unknown, otro: string) =>
  error && typeof error === 'object' && 'error' in error ? String((error as { error: unknown }).error) : otro;

/** Alta, baja y asignación de cuentas. Las reglas contra la escalada de privilegios están en el servidor. */
@Component({
  selector: 'app-usuarios',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="extended-page">
      <header class="page-header"><div>
        <h1 class="page-header__title">Usuarios y accesos</h1>
        <p class="page-header__subtitle">Rol, granjas y piscinas de cada persona.</p></div>
        @if (opciones()) { <button class="btn btn--primary" type="button" (click)="abrir({ modo: 'alta' })">Nuevo usuario</button> }
      </header>

      @if (error()) { <p class="data-error" role="alert">{{ error() }}</p> }
      <div class="extended-layout">
        <section class="surface-card" aria-label="Usuarios">
          <div class="extended-heading"><h2>Cuentas</h2><span>{{ usuarios().length }} visibles</span></div>
          @if (cargando()) { <p>Cargando usuarios…</p> }
          @else if (!usuarios().length) { <p class="empty-state">No hay usuarios visibles.</p> }
          @else {
            <div class="extended-records">
              @for (u of usuarios(); track u.id) {
                <article class="extended-record" [class.is-inactive]="!u.activo">
                  <div class="extended-record__fields">
                    <div><span class="extended-record__label">Nombre</span><strong>{{ u.nombre }}@if (u.propio) { (usted) }</strong></div>
                    <div><span class="extended-record__label">Correo</span><strong>{{ u.email }}</strong></div>
                    <div><span class="extended-record__label">Roles</span><strong>{{ nombres(u.rol_ids, 'roles') }}</strong></div>
                    <div><span class="extended-record__label">Granjas</span><strong>{{ nombres(u.granja_ids, 'granjas') }}</strong></div>
                    <div><span class="extended-record__label">Estado</span>
                      <strong><span class="badge" [class.badge--success]="u.activo" [class.badge--danger]="!u.activo">{{ u.activo ? 'Activo' : 'Desactivado' }}</span></strong></div>
                    <div><span class="extended-record__label">Último acceso</span><strong>{{ u.ultimo_acceso ? fecha(u.ultimo_acceso) : 'Nunca' }}</strong></div>
                  </div>
                  <div class="extended-record__actions">
                    @if (u.propio) { <a class="btn btn--ghost btn--sm" href="#/cuenta">Cambiar mi contraseña</a> }
                    @else {
                      <button class="btn btn--secondary btn--sm" type="button" (click)="abrir({ modo: 'editar', usuario: u })">Editar acceso</button>
                      <button class="btn btn--ghost btn--sm" type="button" (click)="abrir({ modo: 'contrasena', usuario: u })">Contraseña temporal</button>
                      <button class="btn btn--ghost btn--sm" type="button" [disabled]="guardando()" (click)="alternar(u)">{{ u.activo ? 'Desactivar' : 'Reactivar' }}</button>
                    }
                  </div>
                </article>
              }
            </div>
          }
        </section>

        @if (edicion(); as e) {
          <section class="surface-card extended-form" [attr.aria-label]="titulo()">
            <h2>{{ titulo() }}</h2>
            @if (e.modo === 'contrasena') {
              <p class="extended-hint">Se cerrarán todas las sesiones de {{ e.usuario.nombre }}. Comuníquele la contraseña por un canal seguro y pídale cambiarla al entrar.</p>
              <form (submit)="restablecer($event, e.usuario)">
                <label class="form-group"><span class="form-label">Contraseña temporal</span>
                  <input class="form-input" name="nueva" type="password" autocomplete="new-password" required [attr.minlength]="minimo" /></label>
                <div class="extended-record__actions"><button class="btn btn--primary" type="submit" [disabled]="guardando()">Fijar contraseña</button>
                  <button class="btn btn--ghost" type="button" (click)="edicion.set(null)">Cancelar</button></div>
              </form>
            } @else {
              <form (submit)="guardar($event)">
                @if (e.modo === 'alta') {
                  <label class="form-group"><span class="form-label">Correo</span><input class="form-input" name="email" type="email" required maxlength="254" autocomplete="off" /></label>
                }
                <label class="form-group"><span class="form-label">Nombre</span>
                  <input class="form-input" name="nombre" required maxlength="160" [value]="e.modo === 'editar' ? e.usuario.nombre : ''" /></label>
                @if (e.modo === 'alta') {
                  <div class="form-group"><label class="form-label" for="usuario-contrasena">Contraseña temporal</label>
                    <input class="form-input" id="usuario-contrasena" name="contrasena" type="password" autocomplete="new-password" required [attr.minlength]="minimo" aria-describedby="usuario-contrasena-ayuda" />
                    <span class="form-hint" id="usuario-contrasena-ayuda">Al menos {{ minimo }} caracteres.</span></div>
                }
                <fieldset class="choice-group"><legend class="form-label">Roles</legend>
                  @for (rol of opciones()?.roles || []; track rol.id) {
                    <label class="choice"><input type="checkbox" name="rol_ids" [value]="rol.id" [checked]="marcado('rol_ids', rol.id)" /> {{ rol.nombre }}</label>
                  }
                </fieldset>
                <fieldset class="choice-group"><legend class="form-label">Granjas</legend>
                  @for (g of opciones()?.granjas || []; track g.id) {
                    <label class="choice"><input type="checkbox" name="granja_ids" [value]="g.id" [checked]="granjas().has(g.id)" (change)="cambiarGranja(g.id, $event)" /> {{ g.nombre }}</label>
                  }
                </fieldset>
                @if (piscinasVisibles().length) {
                  <fieldset class="choice-group"><legend class="form-label">Piscinas</legend>
                    @for (p of piscinasVisibles(); track p.id) {
                      <label class="choice"><input type="checkbox" name="piscina_ids" [value]="p.id" [checked]="marcado('piscina_ids', p.id)" /> {{ p.codigo }}</label>
                    }
                  </fieldset>
                }
                <div class="extended-record__actions"><button class="btn btn--primary" type="submit" [disabled]="guardando()">{{ e.modo === 'alta' ? 'Crear usuario' : 'Guardar cambios' }}</button>
                  <button class="btn btn--ghost" type="button" (click)="edicion.set(null)">Cancelar</button></div>
              </form>
            }
          </section>
        }
      </div>
    </section>
  `
})
export class UsuariosComponent implements OnInit {
  readonly minimo = MINIMO;
  readonly usuarios = signal<Usuario[]>([]);
  readonly opciones = signal<Opciones | null>(null);
  readonly edicion = signal<Edicion | null>(null);
  readonly granjas = signal(new Set<string>());
  readonly cargando = signal(true);
  readonly guardando = signal(false);
  readonly error = signal('');
  readonly titulo = computed(() => {
    const e = this.edicion();
    return !e ? '' : e.modo === 'alta' ? 'Nuevo usuario' : e.modo === 'editar' ? `Acceso de ${e.usuario.nombre}` : `Contraseña temporal de ${e.usuario.nombre}`;
  });
  readonly piscinasVisibles = computed(() => (this.opciones()?.piscinas || []).filter(p => this.granjas().has(p.granja_id)));
  private readonly clave = new RetryKey();

  async ngOnInit(): Promise<void> { await this.cargar(); }

  private async cargar(): Promise<void> {
    this.cargando.set(true);
    try {
      const [usuarios, opciones] = await Promise.all([
        apiFetch<Usuario[]>('/api/usuarios'), apiFetch<Opciones>('/api/usuarios/opciones')
      ]);
      this.usuarios.set(usuarios);
      this.opciones.set(opciones);
      this.error.set('');
    } catch (error) {
      const texto = mensaje(error, 'No se pudieron consultar los usuarios.');
      this.error.set(texto === 'Permiso denegado' ? 'Su rol no permite gestionar usuarios.' : texto);
    } finally { this.cargando.set(false); }
  }

  nombres(ids: string[], tipo: 'roles' | 'granjas'): string {
    const lista: { id: string; nombre: string }[] = this.opciones()?.[tipo] || [];
    return ids.map(id => lista.find(x => x.id === id)?.nombre).filter(Boolean).join(', ') || '—';
  }

  fecha(valor: string): string { return new Date(valor).toLocaleString('es-EC'); }

  marcado(campo: 'rol_ids' | 'piscina_ids', id: string): boolean {
    const e = this.edicion();
    return e?.modo === 'editar' && e.usuario[campo].includes(id);
  }

  abrir(edicion: Edicion): void {
    this.granjas.set(new Set(edicion.modo === 'editar' ? edicion.usuario.granja_ids : []));
    this.clave.reset();
    this.edicion.set(edicion);
  }

  cambiarGranja(id: string, event: Event): void {
    const siguiente = new Set(this.granjas());
    if ((event.target as HTMLInputElement).checked) siguiente.add(id); else siguiente.delete(id);
    this.granjas.set(siguiente);
  }

  private async enviar(ruta: string, metodo: string, cuerpo: unknown, exito: string): Promise<void> {
    this.guardando.set(true);
    try {
      await apiFetch(ruta, { method: metodo, headers: retryHeaders(this.clave.for([ruta, cuerpo])), body: JSON.stringify(cuerpo) });
      this.clave.reset();
      showToast(exito, 'success');
      this.edicion.set(null);
      await this.cargar();
    } catch (error) {
      showToast(mensaje(error, 'No se pudo guardar'), 'error');
    } finally { this.guardando.set(false); }
  }

  async guardar(event: Event): Promise<void> {
    event.preventDefault();
    const form = event.target as HTMLFormElement;
    if (!form.reportValidity()) return;
    const datos = new FormData(form);
    const marcados = (campo: string) => datos.getAll(campo).map(String);
    if (!marcados('rol_ids').length) return void showToast('Elija al menos un rol', 'error');
    const acceso = { nombre: String(datos.get('nombre')).trim(), rol_ids: marcados('rol_ids'),
      granja_ids: marcados('granja_ids'), piscina_ids: marcados('piscina_ids') };
    const e = this.edicion();
    if (e?.modo === 'alta') {
      await this.enviar('/api/usuarios', 'POST', { ...acceso, email: String(datos.get('email')).trim(),
        contrasena: String(datos.get('contrasena')) }, `Usuario ${acceso.nombre} creado`);
    } else if (e?.modo === 'editar') {
      await this.enviar(`/api/usuarios/${e.usuario.id}`, 'PATCH', acceso, `Acceso de ${acceso.nombre} actualizado`);
    }
  }

  async alternar(u: Usuario): Promise<void> {
    await this.enviar(`/api/usuarios/${u.id}`, 'PATCH', { activo: !u.activo },
      u.activo ? `${u.nombre} desactivado; sus sesiones se cerraron` : `${u.nombre} reactivado`);
  }

  async restablecer(event: Event, u: Usuario): Promise<void> {
    event.preventDefault();
    const form = event.target as HTMLFormElement;
    if (!form.reportValidity()) return;
    await this.enviar(`/api/usuarios/${u.id}/contrasena`, 'POST', { nueva: String(new FormData(form).get('nueva')) },
      `Contraseña temporal fijada para ${u.nombre}`);
  }
}
