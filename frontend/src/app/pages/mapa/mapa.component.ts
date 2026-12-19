import { AfterViewInit, Component, computed, ElementRef, OnDestroy, signal, viewChild } from '@angular/core';
import * as L from 'leaflet';
import { aPoligono, areaHa, situacionDe, SITUACIONES, type Mapa, type PiscinaMapa, type PiscinaTrazada, type Posicion } from '../../../core/mapa';
import { formatMeasurementDate } from '../../../core/measurement';
import { showToast } from '../../../core/toast';
import { borrarTrazado, fetchCercanas, fetchMapa, guardarTrazado, trazarPendientes } from '../../../services/mapa.service';
import { RetryKey } from '../../../shared/form-helpers';
import { EditorTrazado } from './editor-trazado';

type Piscina = PiscinaMapa & Partial<PiscinaTrazada>;

const latLng = ([lng, lat]: Posicion) => L.latLng(lat, lng);
const numero = new Intl.NumberFormat('es-EC', { maximumFractionDigits: 2 });
const RADIO_CERCANAS_M = 2000;
const ZOOM_PISCINA = 16;

@Component({
  selector: 'app-mapa',
  standalone: true,
  template: `
    <div class="page-header">
      <div><h1 class="page-header__title">Mapa de piscinas</h1></div>
      <div class="mapa-filtros">
        <label class="form-label" for="mapa-granja">Granja</label>
        <select class="form-select" id="mapa-granja" [disabled]="!!editando()" (change)="filtrar($event)">
          <option value="">Todas las granjas</option>
          @for (granja of datos()?.granjas; track granja.id) {
            <option [value]="granja.id" [selected]="granja.id === granjaId()">{{ granja.nombre }}</option>
          }
        </select>
      </div>
    </div>

    @if (error()) {
      <p class="data-error" role="alert">{{ error() }}
        @if (!datos()) { <button type="button" class="btn btn--sm" (click)="cargar(true)">Reintentar</button> }</p>
    }

    <div class="mapa-disposicion">
      <section class="mapa-principal" aria-label="Mapa">
        @if (editando(); as piscina) {
          <div class="mapa-edicion" role="group" aria-label="Trazado en curso">
            <div><strong>{{ nuevo() ? 'Trazando' : 'Corrigiendo' }} {{ piscina.codigo }}</strong>
              <p>{{ nuevo() ? 'Toca cada esquina de la piscina, en orden.' : 'Arrastra los puntos blancos. Toca uno pequeño para añadir otro, o uno grande para poder quitarlo.' }}</p></div>
            <p class="mapa-edicion__area" aria-live="polite">{{ puntos() < 3 ? 'Faltan ' + (3 - puntos()) + ' puntos' : formato(area()) + ' ha' }}</p>
            <div class="mapa-edicion__acciones">
              @if (nuevo()) { <button type="button" class="btn btn--sm" (click)="puntoEnCentro()">Punto en el centro</button> }
              <button type="button" class="btn btn--sm" [disabled]="nuevo() ? !puntos() : !hayElegido()" (click)="editor?.quitar()">{{ nuevo() && !hayElegido() ? 'Quitar último punto' : 'Quitar punto elegido' }}</button>
              <button type="button" class="btn btn--sm" [disabled]="guardando()" (click)="cancelar()">Cancelar</button>
              <button type="button" class="btn btn--sm btn--primary" [disabled]="puntos() < 3 || guardando()" (click)="guardar()">{{ guardando() ? 'Guardando…' : 'Guardar trazado' }}</button>
            </div>
          </div>
        }
        <div #lienzo class="mapa-lienzo" [class.mapa-lienzo--editando]="!!editando()" [class.mapa-lienzo--nuevo]="nuevo()"></div>
        <div class="mapa-pie">
          <ul class="mapa-leyenda" aria-label="Estados de las piscinas">
            @for (item of leyenda; track item.nombre) {
              <li><svg width="22" height="14" aria-hidden="true"><rect x="2" y="2" width="18" height="10" rx="2" [attr.fill]="item.color" fill-opacity=".45" [attr.stroke]="item.color" stroke-width="2.5" [attr.stroke-dasharray]="item.linea ? '4 3' : null" /></svg>{{ item.nombre }}</li>
            }
          </ul>
          <button type="button" class="btn btn--sm" [disabled]="ubicando()" (click)="ubicarme()">{{ ubicando() ? 'Buscando…' : 'Dónde estoy' }}</button>
        </div>
        @if (sinFondo()) { <p class="mapa-aviso" role="status">No se pudo cargar la imagen de fondo. Las piscinas siguen en su sitio.</p> }
      </section>

      <aside class="card mapa-panel" aria-label="Piscinas">
        @if (elegida(); as p) {
          <button type="button" class="btn btn--ghost btn--sm mapa-volver" [disabled]="!!editando()" (click)="elegir(null)">← Todas las piscinas</button>
          <div class="mapa-ficha">
            <h2>{{ p.codigo }}</h2>
            <span class="badge {{ insignia(p) }}">{{ estado(p) }}</span>
            <p>{{ p.granja_nombre }}</p>
          </div>
          <dl class="mapa-datos">
            <div><dt>Área trazada</dt><dd>{{ p.area_trazada_ha == null ? 'Sin trazar' : formato(p.area_trazada_ha) + ' ha' }}</dd></div>
            <div><dt>Área en la ficha</dt><dd>{{ p.area_ha ? formato(+p.area_ha) + ' ha' : '—' }}</dd></div>
            <div><dt>Oxígeno</dt><dd>{{ p.oxigeno_mg_l ? formato(+p.oxigeno_mg_l) + ' mg/L' : '—' }}</dd></div>
            <div><dt>pH</dt><dd>{{ p.ph ? formato(+p.ph) : '—' }}</dd></div>
            <div class="mapa-datos__ancho"><dt>Última lectura de agua</dt><dd>{{ fecha(p.ultima_lectura_agua) }}</dd></div>
            <div class="mapa-datos__ancho"><dt>Ciclo</dt><dd>{{ p.ciclo_codigo ?? 'Sin ciclo activo' }}</dd></div>
          </dl>
          @if (p.trazado_origen === 'automatico') {
            <p class="form-note">Posición aproximada, puesta automáticamente. {{ datos()?.puede_trazar ? 'Corrígela sobre la imagen de satélite.' : '' }}</p>
          }
          @if (p.ciclo_id) {
            <div class="mapa-acciones">
              <a class="btn btn--secondary btn--sm" [href]="enlace('form-agua', p)">Agua</a>
              <a class="btn btn--secondary btn--sm" [href]="enlace('form-alimentacion', p)">Alimento</a>
              <a class="btn btn--secondary btn--sm" [href]="enlace('form-muestreo', p)">Muestreo</a>
            </div>
          }
          @if (datos()?.puede_trazar && !editando()) {
            <div class="mapa-acciones">
              @if (p.centro) {
                <button type="button" class="btn btn--primary btn--sm" (click)="editar(p, false)">Corregir trazado</button>
                <button type="button" class="btn btn--sm" (click)="editar(p, true)">Trazar de nuevo</button>
                @if (confirmando()) {
                  <div class="mapa-confirmar" role="group" aria-label="Confirmar borrado"><p>¿Quitar {{ p.codigo }} del mapa? La ficha y sus registros no cambian.</p>
                    <button type="button" class="btn btn--sm" [disabled]="guardando()" (click)="borrar(p)">Sí, quitar</button>
                    <button type="button" class="btn btn--ghost btn--sm" (click)="confirmando.set(false)">Conservar</button></div>
                } @else { <button type="button" class="btn btn--ghost btn--sm" (click)="confirmando.set(true)">Quitar del mapa</button> }
              } @else { <button type="button" class="btn btn--primary btn--sm" (click)="editar(p, true)">Trazar en el mapa</button> }
            </div>
          }
        } @else {
          <div class="card__header"><h2 class="card__title">Piscinas</h2><span class="card__caption">{{ visibles().length }}</span></div>
          @if (cargando()) { <div class="loading-overlay" role="status"><div class="spinner" aria-hidden="true"></div><span>Cargando el mapa…</span></div> }
          @else if (datos() && !visibles().length) { <p class="empty-state">No hay piscinas asignadas en esta selección.</p> }
          @if (datos()?.puede_trazar && pendientes()) {
            <div class="form-note">{{ pendientes() === 1 ? 'Falta 1 piscina' : 'Faltan ' + pendientes() + ' piscinas' }} por trazar.
              <button type="button" class="btn btn--sm" [disabled]="guardando()" (click)="trazarResto()">Ubicar automáticamente</button></div>
          }
          <ul class="mapa-lista">
            @for (p of visibles(); track p.id) {
              <li><button type="button" (click)="elegir(p)"><span><strong>{{ p.codigo }}</strong><small>{{ p.granja_nombre }}</small></span>
                <span class="badge {{ p.centro ? insignia(p) : 'badge--neutral' }}">{{ p.centro ? estado(p) : 'Sin trazar' }}</span></button></li>
            }
          </ul>
        }
      </aside>
    </div>
  `
})
export class MapaComponent implements AfterViewInit, OnDestroy {
  private readonly lienzo = viewChild.required<ElementRef<HTMLElement>>('lienzo');
  readonly datos = signal<Mapa | null>(null);
  readonly cargando = signal(true);
  readonly error = signal('');
  readonly granjaId = signal('');
  private readonly elegidaId = signal<string | null>(null);
  readonly editando = signal<Piscina | null>(null);
  readonly nuevo = signal(false);
  readonly puntos = signal(0);
  readonly area = signal(0);
  readonly hayElegido = signal(false);
  readonly guardando = signal(false);
  readonly confirmando = signal(false);
  readonly ubicando = signal(false);
  readonly sinFondo = signal(false);
  readonly leyenda = Object.values(SITUACIONES);

  private readonly todas = computed<Piscina[]>(() => {
    const datos = this.datos();
    return datos ? [...datos.features.map(x => x.properties), ...datos.sin_trazar]
      .sort((a, b) => a.codigo.localeCompare(b.codigo, 'es', { numeric: true })) : [];
  });
  readonly visibles = computed(() => this.todas().filter(p => !this.granjaId() || p.granja_id === this.granjaId()));
  readonly pendientes = computed(() => this.visibles().filter(p => !p.centro).length);
  readonly elegida = computed(() => this.todas().find(p => p.id === this.elegidaId()) ?? null);

  editor?: EditorTrazado;
  private mapa?: L.Map;
  private readonly piscinas = L.layerGroup();
  private readonly posicion = L.layerGroup();
  private readonly figuras = new Map<string, L.Polygon>();
  private readonly nombres: L.Marker[] = [];
  private readonly clave = new RetryKey();
  private observador?: ResizeObserver;

  ngAfterViewInit(): void {
    const elemento = this.lienzo().nativeElement;
    const mapa = this.mapa = L.map(elemento, { center: [-3.36, -80.02], zoom: 11, maxZoom: 20 });
    // Cada proveedor exige mostrar su atribución.
    const satelite = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      maxNativeZoom: 17, maxZoom: 20, attribution: 'Imágenes © Esri, Maxar, Earthstar Geographics y la comunidad GIS'
    });
    const calles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxNativeZoom: 19, maxZoom: 20, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    });
    for (const capa of [satelite, calles]) {
      capa.on('tileerror', () => this.sinFondo.set(true)).on('tileload', () => this.sinFondo.set(false));
    }
    satelite.addTo(mapa);
    L.control.layers({ 'Satélite': satelite, 'Mapa': calles }, undefined, { collapsed: false }).addTo(mapa);
    L.control.scale({ imperial: false, position: 'bottomright' }).addTo(mapa);
    this.piscinas.addTo(mapa);
    mapa.createPane('ubicacion').style.zIndex = '660'; // Por encima de los rótulos.
    this.posicion.addTo(mapa);

    const ajustarDetalle = () => {
      elemento.classList.toggle('mapa-lienzo--lejos', mapa.getZoom() < 14);
      elemento.classList.toggle('mapa-lienzo--rotulos', mapa.getZoom() >= ZOOM_PISCINA);
      this.separarNombres();
    };
    mapa.on('zoomend', ajustarDetalle);
    ajustarDetalle();
    this.observador = new ResizeObserver(() => mapa.invalidateSize());
    this.observador.observe(elemento);

    this.editor = new EditorTrazado(mapa, () => {
      const puntos = this.editor!.valor;
      this.puntos.set(puntos.length);
      this.area.set(areaHa(puntos));
      this.hayElegido.set(this.editor!.hayElegido);
    });
    void this.cargar(true);
  }

  ngOnDestroy(): void {
    this.observador?.disconnect();
    this.mapa?.remove();
    this.mapa = undefined;
  }

  async cargar(encuadrar = false): Promise<void> {
    this.error.set('');
    try {
      const datos = await fetchMapa();
      if (!this.mapa) return;
      this.datos.set(datos);
      this.pintar();
      if (encuadrar) this.encuadrar();
    } catch (error) { this.error.set(this.mensaje(error, 'No se pudo cargar el mapa.')); }
    finally { this.cargando.set(false); }
  }

  filtrar(evento: Event): void { this.mostrarGranja((evento.target as HTMLSelectElement).value); }

  private mostrarGranja(id: string): void {
    this.granjaId.set(id);
    this.elegir(null);
    this.pintar();
    this.encuadrar();
  }

  elegir(piscina: Piscina | null): void {
    if (this.editando()) return;
    this.elegidaId.set(piscina?.id ?? null);
    this.confirmando.set(false);
    this.resaltar();
    if (!piscina) return;
    // En pantallas estrechas la lista queda debajo del mapa.
    if (matchMedia('(max-width: 1180px)').matches) this.lienzo().nativeElement.scrollIntoView({ block: 'start' });
    const figura = this.figuras.get(piscina.id);
    if (figura) this.mover(figura.getBounds(), { maxZoom: ZOOM_PISCINA, padding: [60, 60] });
    else this.irAGranja(piscina.granja_id);
  }

  editar(piscina: Piscina, nuevo: boolean): void {
    const actual = this.datos()?.features.find(x => x.id === piscina.id)?.geometry.coordinates[0].slice(0, -1) ?? [];
    this.error.set('');
    this.confirmando.set(false);
    this.editando.set(piscina);
    this.nuevo.set(nuevo);
    this.figuras.get(piscina.id)?.remove();
    if (!actual.length) this.irAGranja(piscina.granja_id);
    else this.mover(L.latLngBounds(actual.map(latLng)), { maxZoom: 17, padding: [60, 60] });
    this.editor?.iniciar(nuevo ? [] : actual);
    this.lienzo().nativeElement.scrollIntoView({ block: 'nearest' });
  }

  puntoEnCentro(): void { if (this.mapa) this.editor?.agregar(this.mapa.getCenter()); }

  cancelar(): void {
    this.editor?.terminar();
    this.editando.set(null);
    this.nuevo.set(false);
    this.error.set('');
    this.pintar();
  }

  async guardar(): Promise<void> {
    const piscina = this.editando();
    if (!piscina || !this.editor) return;
    const geometria = aPoligono(this.editor.valor);
    await this.escribir('No se pudo guardar el trazado.', async () => {
      const { area_trazada_ha } = await guardarTrazado(piscina.id, geometria, this.clave.for([piscina.id, geometria]));
      this.clave.reset();
      showToast(`${piscina.codigo} guardada: ${this.formato(area_trazada_ha)} ha`, 'success');
      if (this.mapa) this.cancelar();
    });
  }

  async borrar(piscina: Piscina): Promise<void> {
    await this.escribir('No se pudo quitar la piscina del mapa.', async () => {
      await borrarTrazado(piscina.id);
      this.confirmando.set(false);
      showToast(`${piscina.codigo} ya no está en el mapa`, 'success');
    });
  }

  async trazarResto(): Promise<void> {
    await this.escribir('No se pudieron ubicar las piscinas.', async () => {
      const { trazadas } = await trazarPendientes(this.granjaId() || undefined);
      showToast(`${trazadas} piscinas ubicadas. Revisa su posición.`, 'success');
    });
  }

  private async escribir(fallo: string, accion: () => Promise<void>): Promise<void> {
    this.guardando.set(true);
    this.error.set('');
    try {
      await accion();
      if (this.mapa) await this.cargar();
    } catch (error) { this.error.set(this.mensaje(error, fallo)); }
    finally { this.guardando.set(false); }
  }

  async ubicarme(): Promise<void> {
    if (!navigator.geolocation) return showToast('Este dispositivo no ofrece su ubicación.', 'warning');
    this.ubicando.set(true);
    try {
      const { coords } = await new Promise<GeolocationPosition>((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 15_000 }))
        .catch(() => { throw new Error('No se pudo obtener tu ubicación. Revisa el permiso del navegador.'); });
      if (!this.mapa) return;
      const aqui = L.latLng(coords.latitude, coords.longitude);
      this.posicion.clearLayers();
      L.circle(aqui, { radius: coords.accuracy, color: '#4db5ff', weight: 1, interactive: false, pane: 'ubicacion' }).addTo(this.posicion);
      L.circleMarker(aqui, { radius: 7, color: '#fff', weight: 3, fillColor: '#1477d4', fillOpacity: 1, interactive: false, pane: 'ubicacion' }).addTo(this.posicion);
      this.mapa.setView(aqui, ZOOM_PISCINA, { animate: false });
      const [cercana] = await fetchCercanas([coords.longitude, coords.latitude], RADIO_CERCANAS_M);
      showToast(!cercana ? 'No hay piscinas a menos de 2 km.'
        : cercana.distancia_m === 0 ? `Estás en la piscina ${cercana.codigo}.`
        : `La más cercana es ${cercana.codigo}, a ${this.formato(cercana.distancia_m)} m.`);
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'No se pudieron buscar piscinas cercanas.', 'warning');
    } finally { this.ubicando.set(false); }
  }

  formato(valor: number): string { return numero.format(valor); }
  fecha(valor: string | null): string { return formatMeasurementDate(valor); }
  estado(piscina: Piscina): string { return SITUACIONES[situacionDe(piscina)].nombre; }
  insignia(piscina: Piscina): string { return SITUACIONES[situacionDe(piscina)].insignia; }
  enlace(ruta: string, p: Piscina): string {
    return `#/${ruta}?${new URLSearchParams({ piscina: p.id, granja: p.granja_id, ciclo: p.ciclo_id ?? '', codigo: p.codigo })}`;
  }

  private pintar(): void {
    const datos = this.datos();
    if (!datos || !this.mapa) return;
    this.piscinas.clearLayers();
    this.figuras.clear();
    this.nombres.length = 0;
    const granja = this.granjaId();
    for (const { id, geometry, properties } of datos.features) {
      if (granja && properties.granja_id !== granja) continue;
      const rotulo = document.createElement('span'); // Texto, nunca HTML: el código lo escribe una persona.
      rotulo.textContent = `${properties.alerta ? '⚠ ' : ''}${properties.codigo}`;
      const figura = L.polygon(geometry.coordinates[0].slice(0, -1).map(latLng))
        .bindTooltip(rotulo, { permanent: true, direction: 'center', className: 'mapa-rotulo' })
        .on('click', () => this.elegir(properties))
        .addTo(this.piscinas);
      this.figuras.set(id, figura);
    }
    for (const g of datos.granjas) {
      if (!g.trazadas || (granja && g.id !== granja)) continue;
      const contenido = document.createElement('span');
      contenido.textContent = `${g.nombre.replace(/^granja( camaronera)? /i, '')} · ${g.trazadas}`;
      const nombre = L.marker(latLng(g.centro), { icon: L.divIcon({ className: 'mapa-granja', html: contenido, iconSize: undefined }), title: `${g.nombre}: ${g.trazadas} piscinas` })
        .on('click', () => { if (!this.editando()) this.mostrarGranja(g.id); })
        .addTo(this.piscinas);
      this.nombres.push(nombre);
    }
    this.resaltar();
    this.separarNombres();
  }

  private resaltar(): void {
    const elegida = this.elegidaId();
    for (const { id, properties } of this.datos()?.features ?? []) {
      const { color, linea } = SITUACIONES[situacionDe(properties)];
      const esta = id === elegida;
      this.figuras.get(id)?.setStyle({
        color: esta ? '#ffffff' : color, weight: esta ? 4 : 2.5, dashArray: esta ? undefined : linea, fillColor: color, fillOpacity: esta ? .5 : .3
      });
    }
  }

  /** Baja los nombres de granja que taparían a otro. */
  private separarNombres(): void {
    const mapa = this.mapa;
    if (!mapa) return;
    const puestos: { x: number; y: number; ancho: number }[] = [];
    const nombres = this.nombres.map(marca => ({ caja: marca.getElement()?.firstElementChild as HTMLElement, punto: mapa.latLngToLayerPoint(marca.getLatLng()) }))
      .sort((a, b) => a.punto.y - b.punto.y);
    for (const { caja, punto } of nombres) {
      const alto = caja.offsetHeight + 4, ancho = caja.offsetWidth;
      let y = punto.y;
      for (const otro of puestos) {
        if (Math.abs(otro.x - punto.x) < (otro.ancho + ancho) / 2 + 4 && Math.abs(otro.y - y) < alto) y = otro.y + alto;
      }
      puestos.push({ x: punto.x, y, ancho });
      puestos.sort((a, b) => a.y - b.y);
      caja.style.marginTop = `${y - punto.y}px`;
    }
  }

  /** Sin animación: Leaflet descarta un movimiento si el zoom anterior sigue animándose. */
  private mover(limites: L.LatLngBounds, opciones: L.FitBoundsOptions): void {
    this.mapa?.fitBounds(limites, { ...opciones, animate: false });
  }

  private encuadrar(): void {
    const figuras = [...this.figuras.values()];
    if (figuras.length) this.mover(L.featureGroup(figuras).getBounds(), 
      this.granjaId() ? { padding: [40, 40] } : { paddingTopLeft: [80, 110], paddingBottomRight: [80, 70] });
    else if (this.granjaId()) this.irAGranja(this.granjaId());
  }

  private irAGranja(id: string): void {
    const granja = this.datos()?.granjas.find(g => g.id === id);
    if (granja) this.mapa?.setView(latLng(granja.centro), 15, { animate: false });
  }

  private mensaje(error: unknown, alternativa: string): string {
    const { error: texto, issues } = (error ?? {}) as { error?: string; issues?: { mensaje: string }[] };
    return issues?.[0]?.mensaje ?? texto ?? alternativa;
  }
}
