/** Granja → piscina → ciclo activo: la parte común de los formularios de campo (agua, muestreo y
 *  alimentación). Cada formulario usa los mismos identificadores con su prefijo: `${prefijo}-granja`,
 *  `-piscina`, `-ciclo`, `-crear-ciclo`, `-ciclo-hint`, `-title` y `-fecha`. */
import { crearCiclo, fetchGranjas, fetchSiguienteCiclo, type GranjaRow } from '../services/operacion.service';
import { fetchPiscinas } from '../services/piscina.service';
import { formatPiscinaNombre } from '../core/ciclo-rule';
import type { PiscinaRow } from '../core/models/index';
import { showToast } from '../core/toast';
import { escapeHtml, replaceOptions } from './ui';
import { localDateTimeValue, mensajeDeError, RetryKey } from './form-helpers';

export function getParam(key: string): string {
  const params = new URLSearchParams(window.location.hash.split('?')[1] || '');
  return escapeHtml(params.get(key) || '');
}

export interface Destino { granja_id: string; piscina_id: string; ciclo_id: string; fecha: string }

export interface OpcionesSeleccion {
  prefijo: string;
  /** Título de la pantalla; se completa con la piscina elegida. */
  titulo: string;
  /** Carga propia del formulario, en paralelo con granjas y piscinas. */
  cargar?: () => Promise<void>;
  /** Se avisa cada vez que cambia la granja efectiva (alimentación filtra sus lotes). */
  alCambiarGranja?: (granjaId: string) => void;
  errorCarga?: string;
}

export interface SeleccionCiclo {
  /** Granja, piscina, ciclo y fecha elegidos, o null si falta alguno. */
  destino(): Destino | null;
}

const elemento = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export async function iniciarSeleccionCiclo(op: OpcionesSeleccion): Promise<SeleccionCiclo> {
  const p = op.prefijo;
  const fecha = elemento<HTMLInputElement>(`${p}-fecha`);
  const selectGranja = elemento<HTMLSelectElement>(`${p}-granja`);
  const selectPiscina = elemento<HTMLSelectElement>(`${p}-piscina`);
  const selectCiclo = elemento<HTMLSelectElement>(`${p}-ciclo`);
  const crearCicloButton = elemento<HTMLButtonElement>(`${p}-crear-ciclo`);
  const hintCiclo = elemento<HTMLElement>(`${p}-ciclo-hint`);
  const titulo = elemento<HTMLElement>(`${p}-title`);
  const avisarGranja = op.alCambiarGranja ?? (() => undefined);
  const cycleRetry = new RetryKey();
  let cycleRequest: AbortController | undefined;
  let granjas: GranjaRow[] = [];
  let piscinas: PiscinaRow[] = [];
  fecha.value = localDateTimeValue();

  function rellenarPiscinas(granjaFiltro: string, piscinaASeleccionar?: string) {
    const lista = granjaFiltro !== 'all' ? piscinas.filter(x => x.granja_id === granjaFiltro) : piscinas;
    if (lista.length === 0) {
      selectPiscina.innerHTML = '<option value="" disabled>No hay piscinas para esta granja</option>';
      return;
    }
    replaceOptions(selectPiscina, lista.map(x => ({ value: x.id, label: formatPiscinaNombre(x.codigo, x.granja_nombre) })));
    if (piscinaASeleccionar && lista.some(x => x.id === piscinaASeleccionar)) selectPiscina.value = piscinaASeleccionar;
    else selectPiscina.selectedIndex = 0;
    avisarGranja(granjaFiltro);
  }

  async function actualizarCiclo() {
    const pool = piscinas.find(x => x.id === selectPiscina.value);
    if (!pool) return;
    const granjaReal = pool.granja_id;
    if (selectGranja.value !== granjaReal) selectGranja.value = granjaReal;
    avisarGranja(granjaReal);

    // Solo cuenta la última selección: una respuesta lenta no debe pisar a la más reciente.
    cycleRequest?.abort();
    const { signal } = cycleRequest = new AbortController();
    try {
      const res = await fetchSiguienteCiclo({ piscina_id: pool.id, granja_id: granjaReal, fecha: fecha.value }, signal);
      if (signal.aborted) return;
      const activos = (res.ciclos_existentes || []).filter(c =>
        c.estado === 'activo' && c.piscina_id === pool.id && c.granja_id === granjaReal);
      const preferido = activos.find(c => c.id === getParam('ciclo'))?.id || activos[0]?.id;
      replaceOptions(selectCiclo, activos.length
        ? activos.map(c => ({ value: c.id, label: c.codigo }))
        : [{ value: '', label: 'No hay ciclo activo' }]);
      selectCiclo.value = preferido || '';
      crearCicloButton.hidden = activos.length > 0;
      hintCiclo.textContent = `Registrados en ${res?.year ?? new Date().getFullYear()}: ${res?.total_registrados ?? 0} → Siguiente en secuencia: ${res?.siguiente_codigo ?? ''}`;
      titulo.textContent = `${op.titulo} — ${formatPiscinaNombre(pool.codigo)}`;
    } catch {
      if (signal.aborted) return;
      selectCiclo.innerHTML = '<option value="" selected>No se pudo consultar el ciclo</option>';
      crearCicloButton.hidden = true;
      hintCiclo.textContent = 'No se pudo verificar el ciclo activo';
    }
  }

  function opcionesDeGranja() {
    const opciones = [{ value: 'all', label: 'Todas las granjas' }];
    if (granjas.length > 0) return [...opciones, ...granjas.map(g => ({ value: g.id, label: `${g.nombre} (${g.codigo})` }))];
    // Sin permiso para listar granjas: se deducen de las piscinas visibles.
    const ids = Array.from(new Set(piscinas.map(x => x.granja_id)));
    return [...opciones, ...ids.map(gid => ({
      value: gid, label: piscinas.find(x => x.granja_id === gid)?.granja_nombre || `Granja ${gid.slice(-4)}`
    }))];
  }

  function preseleccionar() {
    const paramPiscina = getParam('piscina'), paramGranja = getParam('granja'), paramCodigo = getParam('codigo');
    const pool = (paramPiscina || paramCodigo) ? piscinas.find(x => x.id === paramPiscina || x.codigo === paramCodigo) : undefined;
    const granja = pool?.granja_id ?? (paramGranja && granjas.some(g => g.id === paramGranja) ? paramGranja : 'all');
    selectGranja.value = granja;
    rellenarPiscinas(granja, pool?.id);
  }

  try {
    const [granjasData, piscinasData] = await Promise.all([
      fetchGranjas().catch(() => [] as GranjaRow[]),
      fetchPiscinas(),
      op.cargar?.()
    ]);
    granjas = Array.isArray(granjasData) ? granjasData : [];
    piscinas = Array.isArray(piscinasData) ? piscinasData : [];
    if (piscinas.length === 0) {
      selectPiscina.innerHTML = '<option value="" disabled>No hay piscinas disponibles</option>';
    } else {
      replaceOptions(selectGranja, opcionesDeGranja());
      preseleccionar();
      await actualizarCiclo();
    }
  } catch {
    selectGranja.innerHTML = '<option value="" disabled>Error al cargar granjas</option>';
    selectPiscina.innerHTML = '<option value="" disabled>Error al cargar piscinas</option>';
    showToast(op.errorCarga ?? 'Error al cargar datos operativos', 'error');
  }

  function escuchar() {
    selectGranja.addEventListener('change', async () => {
      rellenarPiscinas(selectGranja.value);
      await actualizarCiclo();
    });
    selectPiscina.addEventListener('change', async () => {
      const pool = piscinas.find(x => x.id === selectPiscina.value);
      if (pool && selectGranja.value !== pool.granja_id && selectGranja.value !== 'all') selectGranja.value = pool.granja_id;
      await actualizarCiclo();
    });
    fecha.addEventListener('change', actualizarCiclo);
    crearCicloButton.addEventListener('click', crearCicloActivo);
  }

  async function crearCicloActivo() {
    const pool = piscinas.find(x => x.id === selectPiscina.value);
    if (!pool || !fecha.value) return;
    crearCicloButton.disabled = true;
    try {
      const ciclo = { granja_id: pool.granja_id, piscina_id: pool.id, fecha_inicio: new Date(fecha.value).toISOString() };
      await crearCiclo(ciclo, cycleRetry.for(ciclo));
      await actualizarCiclo();
      showToast('Ciclo activo creado', 'success');
    } catch (error: unknown) {
      showToast(mensajeDeError(error, 'No se pudo crear el ciclo'), 'error');
    } finally {
      crearCicloButton.disabled = false;
    }
  }

  escuchar();
  return {
    destino() {
      const pool = piscinas.find(x => x.id === selectPiscina.value);
      const granja = pool ? pool.granja_id : selectGranja.value;
      if (!granja || granja === 'all' || !selectPiscina.value || !selectCiclo.value) return null;
      return {
        granja_id: granja.trim(),
        piscina_id: selectPiscina.value.trim(),
        ciclo_id: selectCiclo.value.trim(),
        fecha: new Date(fecha.value).toISOString()
      };
    }
  };
}
