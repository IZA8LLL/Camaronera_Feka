'use strict';
/* Fase 3: dinero e inventario. Cada caso corresponde a un hallazgo de la auditoría
   (INT-02, INT-03, INT-04, INT-08, INT-09, SEC-09). */
const test = require('node:test');
const assert = require('node:assert/strict');
const { crearEscenario } = require('../test-support/escenario');

test('pagos, ventas, nómina, compras e inventario', async t => {
  const { db, ids, api } = await crearEscenario(t);
  const { dec } = require('../src/config/helpers');
  const mongoose = require('mongoose');
  const oid = () => new mongoose.Types.ObjectId();
  const tenant_id = ids.tenant, granja_id = ids.granja;
  const G = String(granja_id);
  const iso = dias => new Date(Date.now() + dias * 86_400_000).toISOString();
  const contar = (coleccion, filtro = {}) => db.collection(coleccion).countDocuments(filtro);

  const proveedor = oid(), bodega = oid(), balanceado = oid(), quimico = oid(), cliente = oid();
  await db.collection('proveedores').insertOne({ _id: proveedor, tenant_id, codigo: 'PR-1', nombre: 'Balanceados de ensayo', activo: true });
  await db.collection('bodegas').insertOne({ _id: bodega, tenant_id, granja_id, codigo: 'B-1', nombre: 'Bodega central' });
  await db.collection('insumos_productos').insertMany([
    { _id: balanceado, tenant_id, sku: 'BAL-35', nombre: 'Balanceado 35 %', categoria: 'balanceado', activo: true },
    { _id: quimico, tenant_id, sku: 'CAL-01', nombre: 'Cal agrícola', categoria: 'quimico', activo: true }
  ]);
  await db.collection('clientes_empacadoras').insertOne({ _id: cliente, tenant_id, codigo: 'CL-1', nombre: 'Empacadora', activo: true });

  await t.test('INT-03: cada abono queda en el libro de pagos y la suma cuadra con el saldo', async () => {
    const cuenta = oid();
    await db.collection('cuentas_por_pagar_cobrar').insertOne({ _id: cuenta, tenant_id, granja_id, tipo: 'pagar',
      monto_original: dec('1000.00'), saldo_pendiente: dec('1000.00'), estado: 'pendiente' });
    for (const [monto, medio] of [[250.5, 'transferencia'], [99.5, 'efectivo'], [650, 'cheque']]) {
      assert.equal((await api('admin', 'PATCH', `/api/cuentas/${cuenta}/abonar`, { monto, medio, referencia: `REF-${monto}` })).status, 200);
    }
    assert.equal((await api('admin', 'PATCH', `/api/cuentas/${cuenta}/abonar`, { monto: 1 })).status, 409);
    const pagos = await api('admin', 'GET', `/api/cuentas/${cuenta}/pagos`);
    assert.equal(pagos.status, 200);
    assert.equal(pagos.data.length, 3);
    const final = await db.collection('cuentas_por_pagar_cobrar').findOne({ _id: cuenta });
    const suma = pagos.data.reduce((total, pago) => total + Number(pago.monto), 0);
    assert.equal(suma, 1000 - Number(final.saldo_pendiente));
    assert.equal(final.estado, 'pagada');
    assert.deepEqual(pagos.data.map(p => p.medio).sort(), ['cheque', 'efectivo', 'transferencia']);
    assert.equal(pagos.data[0].responsable, 'admin');
    assert.equal(pagos.data.at(-1).saldo_anterior, '1000.00');
    assert.match((await db.collection('logs_auditoria').findOne({ accion: 'abonar', recurso_id: cuenta })).detalle, /abono \d/);
  });

  const cosecha = oid();
  await t.test('INT-02: no se vende más de lo cosechado y cada documento tiene una sola cuenta', async () => {
    await db.collection('cosechas_pesca').insertOne({ _id: cosecha, tenant_id, granja_id, piscina_id: ids.piscina, ciclo_id: ids.ciclo,
      fecha: new Date(), estado: 'ejecutada', peso_neto_kg: dec('1000'), peso_bruto_kg: dec('1020') });
    const control = oid();
    await db.collection('control_calidad_cosecha').insertOne({ _id: control, tenant_id, granja_id, cosecha_id: cosecha,
      analista_id: ids.operador, aprobado: true, fecha: new Date() });
    const venta = (numero, peso_kg) => api('admin', 'POST', '/api/facturas', { granja_id: G, cliente_id: String(cliente),
      cosecha_id: String(cosecha), numero, fecha: iso(-1), vence_at: iso(30), subtotal: 100, impuestos: 0, ...(peso_kg ? { peso_kg } : {}) });
    const a = await venta('V-1', 600);
    assert.equal(a.status, 201);
    const excedida = await venta('V-2', 500);
    assert.equal(excedida.status, 409);
    assert.match(excedida.data.error, /400\.00 kg/);
    assert.equal((await venta('V-3', 400)).status, 201);
    assert.equal((await venta('V-4')).status, 409, 'una venta sin kilos es la cosecha entera');

    // Cinco altas simultáneas de la cuenta de la misma venta: solo una entra.
    const cuenta = { granja_id: G, tipo: 'cobrar', cliente_id: String(cliente), factura_id: a.data.id,
      fecha_emision: iso(-1), vence_at: iso(30), monto_original: 100 };
    const altas = await Promise.all(Array.from({ length: 5 }, () => api('supervisor', 'POST', '/api/cuentas', cuenta)));
    assert.deepEqual(altas.map(r => r.status).sort(), [201, 409, 409, 409, 409]);
    assert.equal(await contar('cuentas_por_pagar_cobrar', { factura_id: new mongoose.Types.ObjectId(a.data.id) }), 1);

    // La calidad no se puede rechazar con ventas vigentes.
    const rechazo = await api('supervisor', 'PATCH', `/api/calidad-cosecha/${control}/decision`, { aprobado: false });
    assert.equal(rechazo.status, 409);
    assert.equal((await db.collection('control_calidad_cosecha').findOne({ _id: control })).aprobado, true);
  });

  await t.test('SEC-09: nadie aprueba ni paga su propia nómina, ni lo que registró', async () => {
    const nomina = (usuario_id, quien = 'admin', inicio = '2026-10-01', fin = '2026-10-31') => api(quien, 'POST', '/api/nomina', {
      granja_id: G, usuario_id: String(usuario_id), periodo_inicio: `${inicio}T00:00:00.000Z`, periodo_fin: `${fin}T23:59:59.000Z`,
      dias_trabajados: 30, sueldo_bruto: 800, deducciones: 80, cuenta_bancaria: 'CUENTA-ENSAYO-01' });
    assert.equal((await nomina(ids.supervisor, 'supervisor')).status, 403, 'registrar la propia');
    const delOperador = await nomina(ids.operador);
    assert.equal(delOperador.status, 201);
    assert.equal((await nomina(ids.operador, 'admin', '2026-10-15', '2026-11-14')).status, 409, 'período que se cruza');
    const estado = (quien, id, valor) => api(quien, 'PATCH', `/api/nomina/${id}/estado`, { estado: valor });
    assert.equal((await estado('admin', delOperador.data.id, 'aprobada')).status, 403, 'quien registra no aprueba');
    assert.equal((await estado('supervisor', delOperador.data.id, 'aprobada')).status, 200);
    assert.equal((await estado('admin', delOperador.data.id, 'pagada')).status, 200);

    const delSupervisor = await nomina(ids.supervisor);
    assert.equal(delSupervisor.status, 201);
    assert.equal((await estado('supervisor', delSupervisor.data.id, 'aprobada')).status, 403, 'la propia');
  });

  await t.test('INT-04: no se alimenta con un lote vencido ni con un producto que no es alimento', async () => {
    const vencido = oid(), cal = oid(), bueno = oid();
    await db.collection('lotes_inventario').insertMany([
      { _id: vencido, tenant_id, granja_id, bodega_id: bodega, producto_id: balanceado, codigo_lote: 'L-VENCIDO', cantidad_actual: dec(100), vence_at: new Date(Date.now() - 86_400_000) },
      { _id: cal, tenant_id, granja_id, bodega_id: bodega, producto_id: quimico, codigo_lote: 'L-CAL', cantidad_actual: dec(100) },
      { _id: bueno, tenant_id, granja_id, bodega_id: bodega, producto_id: balanceado, codigo_lote: 'L-BUENO', cantidad_actual: dec(100), vence_at: new Date(Date.now() + 90 * 86_400_000) }
    ]);
    const alimentar = lote => api('supervisor', 'POST', '/api/alimentacion', { granja_id: G, piscina_id: String(ids.piscina),
      ciclo_id: String(ids.ciclo), lote_id: String(lote), fecha: iso(0), cantidad_kg: 10 });
    const r1 = await alimentar(vencido), r2 = await alimentar(cal);
    assert.deepEqual([r1.status, r2.status], [409, 409]);
    assert.match(r1.data.error, /venció/);
    assert.match(r2.data.error, /no está autorizado como alimento/);
    for (const lote of [vencido, cal]) assert.equal(Number((await db.collection('lotes_inventario').findOne({ _id: lote })).cantidad_actual), 100);
    assert.equal((await alimentar(bueno)).status, 201);
    const disponibles = await api('supervisor', 'GET', '/api/lotes?uso=alimentacion');
    assert.deepEqual(disponibles.data.map(l => l.codigo_lote), ['L-BUENO']);
    assert.equal(disponibles.data[0].producto, 'Balanceado 35 %');
    assert.equal((await api('supervisor', 'GET', '/api/lotes')).data.length, 3, 'el inventario completo sigue visible');
  });

  await t.test('INT-08 e INT-09: el administrador sin granjas compra, otro aprueba, y la recepción abastece el inventario', async () => {
    const orden = await api('admin', 'POST', '/api/ordenes', { granja_id: G, proveedor_id: String(proveedor), bodega_id: String(bodega),
      numero: 'OC-001', lineas: [{ producto_id: String(balanceado), cantidad: 500, precio_unitario: 1.25 }] });
    assert.equal(orden.status, 201, 'INT-08');
    const id = orden.data.id;
    const cuentaPagar = () => api('supervisor', 'POST', '/api/cuentas', { granja_id: G, tipo: 'pagar', proveedor_id: String(proveedor),
      orden_compra_id: id, fecha_emision: iso(-1), vence_at: iso(30), monto_original: 625 });
    assert.equal((await cuentaPagar()).status, 409, 'orden en borrador');
    assert.equal((await api('admin', 'POST', `/api/ordenes/${id}/recepcion`, { lotes: [{ codigo_lote: 'OC1-L1' }] })).status, 409, 'sin aprobar');
    assert.equal((await api('admin', 'PATCH', `/api/ordenes/${id}/estado`, { estado: 'aprobada' })).status, 403, 'autoaprobación');
    const listado = await api('admin', 'GET', '/api/ordenes');
    assert.equal(listado.data[0].propia, true);
    assert.equal((await api('supervisor', 'PATCH', `/api/ordenes/${id}/estado`, { estado: 'aprobada' })).status, 200);
    assert.equal((await cuentaPagar()).status, 201);
    assert.equal((await api('admin', 'PATCH', `/api/ordenes/${id}/estado`, { estado: 'cancelada' })).status, 409, 'ya tiene cuenta');

    assert.equal((await api('admin', 'POST', `/api/ordenes/${id}/recepcion`, { lotes: [{ codigo_lote: 'L-BUENO' }] })).status, 409, 'código repetido');
    assert.equal((await api('admin', 'POST', `/api/ordenes/${id}/recepcion`, { lotes: [{ codigo_lote: 'X', vence_at: iso(-1) }] })).status, 400, 'ya vencido');
    const recibida = await api('admin', 'POST', `/api/ordenes/${id}/recepcion`, { lotes: [{ codigo_lote: 'OC1-L1', vence_at: iso(120) }] });
    assert.equal(recibida.status, 201);
    assert.equal((await api('admin', 'POST', `/api/ordenes/${id}/recepcion`, { lotes: [{ codigo_lote: 'OC1-L2' }] })).status, 409, 'dos veces');
    const lote = await db.collection('lotes_inventario').findOne({ codigo_lote: 'OC1-L1' });
    assert.equal(Number(lote.cantidad_actual), 500);
    assert.equal(Number(lote.costo_unitario), 1.25);
    assert.equal(await contar('movimientos_kardex', { lote_id: lote._id, tipo: 'entrada' }), 1);

    const comida = await api('supervisor', 'POST', '/api/alimentacion', { granja_id: G, piscina_id: String(ids.piscina),
      ciclo_id: String(ids.ciclo), lote_id: String(lote._id), fecha: iso(0), cantidad_kg: 25 });
    assert.equal(comida.status, 201, 'se alimenta con lo recibido');
    assert.equal(Number((await db.collection('lotes_inventario').findOne({ _id: lote._id })).cantidad_actual), 475);
    assert.equal(await contar('logs_auditoria', { recurso: 'ordenes_compra' }), 3);
  });
});
