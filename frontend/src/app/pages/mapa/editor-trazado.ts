import * as L from 'leaflet';
import type { Posicion } from '../../../core/mapa';

const icono = (clase: string) => L.divIcon({ className: `punto ${clase}`, iconSize: [36, 36] });

/**
 * Dibuja y corrige el contorno de una piscina.
 * En un contorno nuevo cada toque del mapa añade un punto; en uno existente se arrastran
 * los puntos o se tocan los intermedios para añadir más.
 */
export class EditorTrazado {
  private readonly capa = L.layerGroup();
  private readonly contorno = L.polygon([], { color: '#ffffff', weight: 3, fillColor: '#4db5ff', fillOpacity: .35, interactive: false });
  private puntos: L.LatLng[] = [];
  private elegido = -1;
  private readonly alTocarMapa = (evento: L.LeafletMouseEvent) => this.agregar(evento.latlng);

  constructor(private readonly mapa: L.Map, private readonly alCambiar: () => void) {}

  get valor(): Posicion[] { return this.puntos.map(p => [p.lng, p.lat]); }
  get hayElegido(): boolean { return this.elegido >= 0; }

  iniciar(contorno: Posicion[]): void {
    this.puntos = contorno.map(([lng, lat]) => L.latLng(lat, lng));
    this.elegido = -1;
    this.capa.addTo(this.mapa);
    if (!contorno.length) this.mapa.on('click', this.alTocarMapa);
    this.mapa.doubleClickZoom.disable();
    this.pintar();
  }

  terminar(): void {
    this.mapa.off('click', this.alTocarMapa);
    this.mapa.doubleClickZoom.enable();
    this.capa.clearLayers().remove();
    this.puntos = [];
  }

  agregar(punto: L.LatLng): void {
    this.puntos.push(punto);
    this.elegido = -1;
    this.pintar();
  }

  /** Quita el punto elegido o, si no hay ninguno, el último. */
  quitar(): void {
    this.puntos.splice(this.elegido >= 0 ? this.elegido : this.puntos.length - 1, 1);
    this.elegido = -1;
    this.pintar();
  }

  private pintar(): void {
    this.capa.clearLayers();
    this.contorno.setLatLngs(this.puntos).addTo(this.capa);
    this.puntos.forEach((punto, i) => this.vertice(punto, i));
    if (this.puntos.length > 2) this.puntos.forEach((_, i) => this.intermedio(i));
    this.alCambiar();
  }

  private vertice(punto: L.LatLng, i: number): void {
    const marca = L.marker(punto, {
      draggable: true, autoPan: true, zIndexOffset: 500,
      icon: icono(i === this.elegido ? 'punto--elegido' : 'punto--vertice'), title: `Punto ${i + 1}`
    }).addTo(this.capa);
    const mover = (destino: L.LatLng) => {
      this.puntos[i] = destino;
      this.contorno.setLatLngs(this.puntos);
      this.alCambiar();
    };
    marca.on('drag', () => mover(marca.getLatLng()));
    marca.on('dragend', () => this.pintar());
    marca.on('click', () => { this.elegido = this.elegido === i ? -1 : i; this.pintar(); });
    const elemento = marca.getElement()!;
    elemento.setAttribute('aria-label', `Punto ${i + 1}. Flechas para moverlo, Intro para elegirlo`);
    elemento.addEventListener('keydown', evento => {
      const paso = ({ ArrowUp: [0, -4], ArrowDown: [0, 4], ArrowLeft: [-4, 0], ArrowRight: [4, 0] } as Record<string, [number, number]>)[evento.key];
      if (!paso) return;
      evento.preventDefault();
      evento.stopPropagation(); // Las flechas también desplazan el mapa.
      marca.setLatLng(this.mapa.containerPointToLatLng(this.mapa.latLngToContainerPoint(marca.getLatLng()).add(paso)));
      mover(marca.getLatLng());
    });
  }

  private intermedio(i: number): void {
    const a = this.puntos[i], b = this.puntos[(i + 1) % this.puntos.length];
    const centro = L.latLng((a.lat + b.lat) / 2, (a.lng + b.lng) / 2);
    L.marker(centro, { icon: icono('punto--intermedio'), title: 'Añadir un punto aquí' })
      .on('click', () => { this.puntos.splice(i + 1, 0, centro); this.elegido = -1; this.pintar(); })
      .addTo(this.capa);
  }
}
