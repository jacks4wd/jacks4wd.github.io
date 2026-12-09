/* Jacks4WD – Notas de entrega, Resumen administrativo y Cuentas (solo administrador)
 * Reemplaza al sistema administrativo externo para las notas de entrega.
 *  · Notas de entrega: manuales o con los ítems de una reparación o un presupuesto.
 *    Cada línea lleva tipo (Und., M/o, Kit…), cantidad, costo y PVP.
 *  · Cerrar la nota exige el/los métodos de pago (pagos combinados que sumen el total).
 *  · Resumen: facturado y ganancia (PVP − costo) del mes; la mano de obra (M/o) se asigna
 *    al técnico de la nota y le corresponde el 40 %.
 *  · Cuentas: cada método de pago es una cuenta con su saldo (pagos − retiros).
 *    Un retiro baja el saldo de la cuenta pero NO cambia las ganancias.
 * Datos: db.notas (tabla "notas") y db.movimientos (tabla "movimientos", retiros).
 * NO modifica revisiones, presupuestos ni reparaciones (solo anota el N° de nota de entrega
 * en la reparación de origen si estaba vacío).
 */

const METODOS_PAGO = [
  { id: 'bs_danny', n: 'Bolívares cuenta Danny' },
  { id: 'bs_jackson', n: 'Bolívares cuenta Jackson' },
  { id: 'binance', n: 'Binance USDT' },
  { id: 'zelle', n: 'Zelle' },
  { id: 'efectivo', n: 'Efectivo' },
];
// "Crédito" no es una cuenta: lo que se cierra a crédito queda en "Cuentas por cobrar" y
// entra a las cuentas a medida que el cliente abona.
const METODO_CREDITO = 'credito';
const METODOS_CIERRE = [...METODOS_PAGO, { id: METODO_CREDITO, n: 'Crédito' }];
const esCredito = (id) => id === METODO_CREDITO;
const nombreMetodo = (id) => METODOS_CIERRE.find((m) => m.id === id)?.n || id;

// ---------- Bolívares: monto en Bs y tasa ----------
// Las cuentas y el resumen siguen en USD; en Bs se guarda el monto recibido y la tasa usada.
const esMetodoBs = (id) => String(id || '').startsWith('bs_');
// Número en formato venezolano o con punto decimal: "116.230" = 116230, "116.230,50", "929,84", "929.84"
function parseBs(s) {
  s = String(s ?? '').trim().replace(/\s|bs\.?/gi, '');
  if (!s) return NaN;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, ''); // solo puntos de miles
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}
const fmtBs = (n) => (Number.isFinite(n) ? n.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 4 }) : '');
const TASA_KEY = 'jacks4wd-tasa-bs';
function tasaGuardada() {
  try { const t = JSON.parse(localStorage.getItem(TASA_KEY) || 'null'); return t && t.fecha === hoyISO() && t.tasa > 0 ? t.tasa : NaN; } catch { return NaN; }
}
function guardarTasa(tasa) { try { localStorage.setItem(TASA_KEY, JSON.stringify({ tasa, fecha: hoyISO() })); } catch { /* sin almacenamiento */ } }
// Tasa oficial BCV del día (fuente pública ve.dolarapi.com). Devuelve NaN si no hay conexión.
async function tasaBCV() {
  try {
    const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 8000);
    const r = await fetch('https://ve.dolarapi.com/v1/dolares/oficial', { signal: ctl.signal, cache: 'no-store' });
    clearTimeout(tm);
    const d = await r.json();
    const tasa = Math.round(Number(d?.promedio) * 10000) / 10000;
    if (tasa > 0) { guardarTasa(tasa); return tasa; }
  } catch { /* sin conexión: se escribe a mano */ }
  return NaN;
}
const detalleBs = (p) => (esMetodoBs(p.metodo) && p.montoBs > 0 ? ` (${fmtBs(p.montoBs)} Bs a ${fmtBs(p.tasa)})` : '');
const COMISION_TECNICO = 0.40; // el técnico gana 40 $ por cada 100 $ de mano de obra
const ESTADOS_NOTA = { abierta: 'Abierta', cerrada: 'Cerrada' };
const METODO_KEY = 'jacks4wd-ultimo-metodo';
const numNota = (n) => '#' + String(n || 0).padStart(4, '0');
const siguienteNumeroNota = () => Math.max(0, ...(db.notas || []).map((n) => n.numero || 0)) + 1;

// ===================== CÁLCULOS =====================
const esMO = (it) => it.unidad === 'M/o';
const n0 = (x) => (Number.isFinite(x) ? x : 0);
const lineaPVP = (it) => r2(n0(it.cant) * n0(it.pvp));
// En la mano de obra (M/o) el costo NO se escribe: es el 40 % del PVP, lo que se le paga al técnico
const costoUnit = (it) => (esMO(it) ? r2(n0(it.pvp) * COMISION_TECNICO) : it.costo);
const lineaCosto = (it) => r2(n0(it.cant) * n0(costoUnit(it)));
const itemsNota = (n) => (n.items || []).filter((it) => (it.desc || '').trim() || Number.isFinite(it.pvp));

function totalesNota(n) {
  const its = itemsNota(n);
  const total = r2(its.reduce((a, it) => a + lineaPVP(it), 0));
  const costo = r2(its.filter((it) => !esMO(it)).reduce((a, it) => a + lineaCosto(it), 0)); // costo de productos
  const mo = r2(its.filter(esMO).reduce((a, it) => a + lineaPVP(it), 0));
  const comision = r2(mo * COMISION_TECNICO);
  // La ganancia ya descuenta lo que se le paga al técnico (40 % de la mano de obra)
  return { total, costo, ganancia: r2(total - costo - comision), mo, comision };
}

// Resumen de un mes ("AAAA-MM"): solo notas cerradas, por la fecha de la nota
function resumenMes(mes) {
  const notas = (db.notas || []).filter((n) => n.estado === 'cerrada' && (n.fecha || '').startsWith(mes));
  const r = { notas: notas.length, total: 0, costo: 0, ganancia: 0, mo: 0, comision: 0, tecnicos: {}, metodos: {} };
  notas.forEach((n) => {
    const t = totalesNota(n);
    r.total += t.total; r.costo += t.costo; r.ganancia += t.ganancia; r.mo += t.mo; r.comision += t.comision;
    if (t.mo) {
      const k = n.tecnico || '';
      const x = r.tecnicos[k] || (r.tecnicos[k] = { notas: 0, mo: 0, comision: 0, lista: [] });
      x.notas++; x.mo += t.mo; x.comision += t.comision;
      x.lista.push({ id: n.id, numero: n.numero, fecha: n.fecha, cliente: n.cliente, vehiculo: n.vehiculo, mo: t.mo, comision: t.comision });
    }
    (n.pagos || []).forEach((p) => {
      r.metodos[p.metodo] = (r.metodos[p.metodo] || 0) + p.monto;
      if (p.montoBs > 0) (r.metodosBs || (r.metodosBs = {}))[p.metodo] = ((r.metodosBs || {})[p.metodo] || 0) + p.montoBs;
    });
  });
  // Abonos de cuentas por cobrar: cuentan como cobrado en el mes en que se recibieron
  (db.notas || []).filter((n) => n.estado === 'cerrada').forEach((n) => (n.abonos || []).forEach((a) => {
    if (!(a.fecha || '').startsWith(mes)) return;
    r.metodos[a.metodo] = (r.metodos[a.metodo] || 0) + a.monto;
    if (a.montoBs > 0) (r.metodosBs || (r.metodosBs = {}))[a.metodo] = ((r.metodosBs || {})[a.metodo] || 0) + a.montoBs;
  }));
  ['total', 'costo', 'ganancia', 'mo', 'comision'].forEach((k) => (r[k] = r2(r[k])));
  Object.values(r.tecnicos).forEach((x) => { x.mo = r2(x.mo); x.comision = r2(x.comision); });
  return r;
}

// Movimientos de una cuenta en orden (ingresos por notas cerradas y retiros) con saldo acumulado
// Las cuentas en bolívares llevan su saldo en Bs (lo que entra y sale en Bs); las demás en USD.
// Un movimiento en Bs sin monto en Bs (registrado antes de existir este dato) queda "sin Bs":
// se muestra con su valor en USD para completarlo y no suma al saldo hasta entonces.
const monedaCuenta = (cuenta) => (esMetodoBs(cuenta) ? 'Bs' : 'USD');
const fmtMontoCuenta = (cuenta, x) => (esMetodoBs(cuenta) ? `${fmtBs(x)} Bs` : `${fmtUSD(x)} USD`);
function movimientosCuenta(cuenta) {
  const enBs = esMetodoBs(cuenta);
  const movs = [];
  (db.notas || []).filter((n) => n.estado === 'cerrada').forEach((n) => (n.pagos || []).forEach((p, pi) => {
    if (p.metodo !== cuenta) return;
    const sinBs = enBs && !(p.montoBs > 0);
    movs.push({
      tipo: 'ingreso', fecha: n.fechaCierre || n.fecha, orden: n.cerradoEn || n.fechaCierre || '',
      monto: enBs ? (sinBs ? 0 : r2(p.montoBs)) : r2(p.monto), usd: r2(p.monto), tasa: p.tasa, sinBs,
      texto: `Nota de entrega ${numNota(n.numero)}${n.cliente ? ' · ' + n.cliente : ''}`, vehiculo: n.vehiculo || '', ref: p.ref || '', notaId: n.id, pagoIdx: pi,
    });
  }));
  // Abonos a cuentas por cobrar recibidos en esta cuenta
  (db.notas || []).filter((n) => n.estado === 'cerrada').forEach((n) => (n.abonos || []).forEach((a) => {
    if (a.metodo !== cuenta) return;
    const sinBs = enBs && !(a.montoBs > 0);
    movs.push({
      tipo: 'ingreso', fecha: a.fecha, orden: a.creado || '',
      monto: enBs ? (sinBs ? 0 : r2(a.montoBs)) : r2(a.monto), usd: r2(a.monto), tasa: a.tasa, sinBs,
      texto: `Abono a nota ${numNota(n.numero)}${n.cliente ? ' · ' + n.cliente : ''}`, vehiculo: n.vehiculo || '', ref: a.ref || '', notaId: n.id, abonoId: a.id,
    });
  }));
  (db.movimientos || []).filter((m) => m.tipo === 'deposito' && m.cuenta === cuenta).forEach((m) => {
    const sinBs = enBs && !(m.montoBs > 0);
    movs.push({ tipo: 'ingreso', deposito: true, fecha: m.fecha, orden: m.creado || '', monto: enBs ? (sinBs ? 0 : r2(m.montoBs)) : r2(m.monto), usd: r2(m.monto), sinBs, texto: m.motivo || 'Saldo añadido', por: m.por || '', id: m.id });
  });
  (db.movimientos || []).filter((m) => m.tipo === 'retiro' && m.cuenta === cuenta).forEach((m) => {
    const sinBs = enBs && !(m.montoBs > 0);
    movs.push({ tipo: 'retiro', fecha: m.fecha, orden: m.creado || '', monto: enBs ? (sinBs ? 0 : -r2(m.montoBs)) : -r2(m.monto), usd: -r2(m.monto), sinBs, texto: m.motivo || 'Retiro', por: m.por || '', id: m.id });
  });
  // Por fecha; el mismo día, primero los ingresos y luego los retiros
  movs.sort((a, b) => a.fecha.localeCompare(b.fecha) || (a.tipo === b.tipo ? 0 : a.tipo === 'ingreso' ? -1 : 1) || String(a.orden).localeCompare(String(b.orden)));
  let saldo = 0;
  movs.forEach((m) => (m.saldo = saldo = r2(saldo + m.monto)));
  return movs;
}
const saldoCuenta = (cuenta) => movimientosCuenta(cuenta).at(-1)?.saldo || 0;
const pendientesBs = (cuenta) => (esMetodoBs(cuenta) ? movimientosCuenta(cuenta).filter((m) => m.sinBs).length : 0);

// Completar el monto en Bs de un pago o retiro antiguo de una cuenta en bolívares
async function completarBs(mov) {
  const usd = Math.abs(mov.usd || 0);
  const v = await pedirDato({
    titulo: 'Monto en bolívares',
    texto: `${mov.tipo === 'ingreso' ? 'Pago' : 'Retiro'} del ${fmtFecha(mov.fecha)} registrado en ${fmtUSD(usd)} USD. Escribe cuántos Bs fueron realmente (o la tasa usada, ej. 929,84, y se calcula).`,
    etiqueta: 'Monto en Bs o tasa', placeholder: 'Ej: 116.230,00', boton: 'Guardar',
  });
  if (v == null) return;
  let bs = parseBs(v);
  if (!(bs > 0)) { await avisar('Escribe un monto válido en Bs.'); return; }
  // Un número pequeño se toma como tasa (Bs por USD)
  if (usd > 0 && bs < usd * 20) {
    const esTasa = await confirmar(`¿${fmtBs(bs)} es la tasa? Se registrarán ${fmtBs(r2(bs * usd))} Bs.`, { si: 'Sí, es la tasa', no: `No, son ${fmtBs(bs)} Bs` });
    if (esTasa) bs = r2(bs * usd);
  }
  if (mov.tipo === 'ingreso') {
    const n = db.notas.find((x) => x.id === mov.notaId);
    const p = mov.abonoId ? n?.abonos?.find((a) => a.id === mov.abonoId) : n?.pagos?.[mov.pagoIdx]; if (!p) return;
    p.montoBs = r2(bs); p.tasa = usd > 0 ? Math.round((bs / usd) * 10000) / 10000 : p.tasa;
  } else {
    const m = db.movimientos.find((x) => x.id === mov.id); if (!m) return;
    m.montoBs = r2(bs);
  }
  await guardar(); pintarAdmin();
  toast(`Monto en Bs guardado: ${fmtBs(bs)} Bs`);
}

// ===================== VALIDACIÓN DE DATOS (se llama desde normalizarDatos) =====================
function normalizarNotas(d, { id, fecha, num, lista }) {
  const txt = (v, max = 300) => String(v ?? '').slice(0, max);
  const metodos = METODOS_PAGO.map((m) => m.id);
  d.notas = lista(d.notas).map((n) => {
    n.numero = Math.max(0, Math.floor(num(n.numero) || 0));
    n.fecha = fecha(n.fecha) || hoyISO();
    n.estado = n.estado === 'cerrada' ? 'cerrada' : 'abierta';
    n.vehiculoId = id(n.vehiculoId);
    ['cliente', 'telefono', 'vehiculo', 'tecnico', 'cerradoPor'].forEach((k) => (n[k] = txt(n[k], 200)));
    n.notas = txt(n.notas, 3000);
    n.fechaCierre = fecha(n.fechaCierre);
    n.cerradoEn = txt(n.cerradoEn, 40);
    if (n.numAnotado !== undefined) { n.numAnotado = Math.max(0, Math.floor(num(n.numAnotado) || 0)); if (!n.numAnotado) delete n.numAnotado; }
    n.creado = txt(n.creado, 40);
    if (n.origen && typeof n.origen === 'object' && ['reparacion', 'presupuesto'].includes(n.origen.tipo)) {
      n.origen = { tipo: n.origen.tipo, id: id(n.origen.id), numero: Math.max(0, Math.floor(num(n.origen.numero) || 0)), reparacionId: id(n.origen.reparacionId) };
    } else delete n.origen;
    n.items = lista(n.items).slice(0, 300).map((it) => ({
      cant: num(it.cant) ?? 0, unidad: txt(it.unidad, 20) || 'Und.', desc: txt(it.desc, 500), sku: txt(it.sku, 80),
      costo: num(it.costo) ?? NaN, pvp: num(it.pvp) ?? NaN,
    }));
    const pagos = (arr) => lista(arr).slice(0, 20).filter((p) => metodos.includes(p.metodo) || esCredito(p.metodo)).map((p) => {
      const x = { metodo: p.metodo, monto: r2(num(p.monto) ?? 0), ref: txt(p.ref, 120) };
      // Pagos en bolívares: monto recibido en Bs y tasa usada
      const bs = num(p.montoBs), tasa = num(p.tasa);
      if (esMetodoBs(p.metodo) && bs > 0 && tasa > 0) { x.montoBs = r2(bs); x.tasa = Math.round(tasa * 10000) / 10000; }
      return x;
    });
    n.pagos = n.estado === 'cerrada' ? pagos(n.pagos) : [];
    n.pagosPrevios = pagos(n.pagosPrevios);
    if (!n.pagosPrevios.length) delete n.pagosPrevios;
    // Abonos a la parte a crédito (cuentas por cobrar); cada uno entra a una cuenta
    n.abonos = lista(n.abonos).slice(0, 200).filter((a) => metodos.includes(a.metodo) && num(a.monto) > 0).map((a) => {
      const x = { id: id(a.id) || uid(), fecha: fecha(a.fecha) || hoyISO(), metodo: a.metodo, monto: r2(num(a.monto)), ref: txt(a.ref, 120), creado: txt(a.creado, 40), por: txt(a.por, 100) };
      if (id(a.cobroId)) x.cobroId = id(a.cobroId); // abonos registrados juntos en un mismo cobro
      const bs = num(a.montoBs), tasa = num(a.tasa);
      if (esMetodoBs(a.metodo) && bs > 0 && tasa > 0) { x.montoBs = r2(bs); x.tasa = Math.round(tasa * 10000) / 10000; }
      return x;
    });
    if (!n.abonos.length) delete n.abonos;
    return n;
  });
  d.movimientos = lista(d.movimientos).filter((m) => ['retiro', 'deposito'].includes(m.tipo) && metodos.includes(m.cuenta)).map((m) => {
    const x = {
      id: m.id, tipo: m.tipo, cuenta: m.cuenta, monto: r2(Math.max(0, num(m.monto) ?? 0)),
      fecha: fecha(m.fecha) || hoyISO(), motivo: txt(m.motivo, 300), creado: txt(m.creado, 40), por: txt(m.por, 100),
    };
    const bs = num(m.montoBs); if (esMetodoBs(m.cuenta) && bs > 0) x.montoBs = r2(bs); // retiro o saldo en bolívares
    // Pago semanal a un técnico: a quién, qué semana y cuánto en USD (antes se perdía al recargar)
    if (m.pagoTec && typeof m.pagoTec === 'object' && fecha(m.pagoTec.lunes)) x.pagoTec = { tecnico: txt(m.pagoTec.tecnico, 100), lunes: fecha(m.pagoTec.lunes) };
    const usd = num(m.usd); if (usd > 0) x.usd = r2(usd);
    const tasa = num(m.tasa); if (tasa > 0) x.tasa = tasa;
    return x;
  });
}

// Los JSON guardan NaN como null; para la interfaz se usa NaN = "vacío"
const fmtCampo = (x) => (Number.isFinite(x) ? String(x) : '');
const quienSoy = () => (typeof Nube !== 'undefined' && Nube.perfil?.nombre) || '';

// ===================== NAVEGACIÓN =====================
let notaEdit = null;   // nota abierta en el editor (null = listado)
let notaDirty = false;
let admSub = 'resumen'; // resumen | cuentas
let admMes = hoyISO().slice(0, 7);
let admCuenta = null;   // cuenta abierta en detalle

function abrirSeccionNotas(tab) {

  if (tab === 'admin') { admCuenta = null; pintarAdmin(); }
  else if (!notaDirty) { notaEdit = null; pintarNotas(); }
}

function renderNotas() {
  if (!db.notas) db.notas = [];
  if (!db.movimientos) db.movimientos = [];
  if (!(typeof soloLectura === 'function' && soloLectura())) culminarReparacionesPendientes();
  if (!notaDirty) pintarNotas();
  pintarAdmin();
  actualizarBadgeCobrar();
}

// ===================== LISTADO DE NOTAS =====================
let notaFiltro = { q: '', estado: '' };

function pintarNotas() {
  const cont = $('#tab-notas'); if (!cont) return;
  if (notaEdit) return pintarEditorNota();
  const q = norm(notaFiltro.q).trim();
  const lista = (db.notas || [])
    .filter((n) => !notaFiltro.estado || n.estado === notaFiltro.estado)
    .filter((n) => !q || norm([numNota(n.numero), n.numero, n.cliente, n.telefono, n.vehiculo, n.tecnico, ...n.items.map((i) => i.desc)].join(' ')).includes(q))
    .sort((a, b) => (b.numero || 0) - (a.numero || 0));
  cont.innerHTML = `<div class="card">
    <div class="form-head">
      <div>
        <h2>Notas de entrega</h2>
        <p class="hint u-m0">Crea la nota a mano, o desde un presupuesto o una reparación con su botón «Crear nota de entrega». Al cerrarla se registra el pago en las cuentas.</p>
      </div>
      <div class="nota-nuevas">
        <button type="button" class="btn primary" data-nt="nueva">+ Nota manual</button>
      </div>
    </div>
    <div class="filtros">
      <input id="nt-buscar" aria-label="Buscar notas de entrega" type="search" placeholder="Buscar por número, cliente, vehículo, técnico o descripción…" value="${esc(notaFiltro.q)}">
      <select id="nt-filtro" aria-label="Filtrar notas de entrega por estado">
        <option value="">Todas</option>
        <option value="abierta" ${notaFiltro.estado === 'abierta' ? 'selected' : ''}>Abiertas</option>
        <option value="cerrada" ${notaFiltro.estado === 'cerrada' ? 'selected' : ''}>Cerradas</option>
      </select>
      <span class="leyenda-estado" aria-hidden="true"><span class="punto-estado abierta"></span>Abierta <span class="punto-estado cerrada"></span>Cerrada</span>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>N°</th><th>Fecha</th><th>Cliente</th><th>Vehículo</th><th class="num">Total USD</th><th class="num">Ganancia</th><th>Pago</th><th class="nota-acc">Acciones</th></tr></thead>
        <tbody>${lista.map((n) => {
          const t = totalesNota(n);
          return `<tr data-ntid="${n.id}">
            <td class="nota-num"><span class="punto-estado ${n.estado}" title="${ESTADOS_NOTA[n.estado]}" aria-hidden="true"></span><strong>${numNota(n.numero)}</strong><span class="sr-only"> · ${ESTADOS_NOTA[n.estado]}</span></td>
            <td>${fmtFecha(n.fecha)}</td>
            <td>${esc(n.cliente || '—')}</td>
            <td>${esc(n.vehiculo || '—')}</td>
            <td class="num"><strong>${fmtUSD(t.total)}</strong></td>
            <td class="num">${fmtUSD(t.ganancia)}</td>
            <td>${pagoNotaHTML(n)}</td>
            <td class="nota-acc"><div class="acciones-fila"><button class="btn tiny ghost" data-ntl="abrir" title="Abrir">${n.estado === 'cerrada' ? '<svg class="ico" width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>' : '<svg class="ico" width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>'}</button><button class="btn tiny ghost" data-ntl="pdf">PDF</button><button class="btn tiny danger" data-ntl="eliminar" title="Eliminar nota" aria-label="Eliminar nota ${numNota(n.numero)}"><svg class="ico" width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="m19 6-1 14H6L5 6"/></svg></button></div></td>
          </tr>`;
        }).join('')}</tbody>
      </table>
    </div>
    ${lista.length ? '' : `<p class="vacio">${(db.notas || []).length ? 'Ninguna nota coincide con la búsqueda.' : 'Aún no hay notas de entrega.'}</p>`}
  </div>`;
}

// Columna «Pago» de la lista: métodos de la nota y, si fue a crédito, cuánto se debe o cómo se cobró
const metodosAbonos = (n) => [...new Set((n.abonos || []).map((a) => nombreMetodo(a.metodo)))].join(' + ');
function pagoNotaHTML(n) {
  if (n.estado !== 'cerrada') return '<small>—</small>';
  const base = `<small>${n.pagos.map((p) => esc(nombreMetodo(p.metodo))).join(' + ')}</small>`;
  if (!(creditoNota(n) > 0)) return base;
  const pend = pendienteNota(n); const ab = totalAbonos(n);
  if (pend > 0) return `${base}<br><small class="neg"><strong>Debe ${fmtUSD(pend)}</strong>${ab > 0 ? ` · abonó ${fmtUSD(ab)} (${esc(metodosAbonos(n))})` : ''}</small>`;
  const ult = (n.abonos || []).map((a) => a.fecha).sort().at(-1);
  return `${base}<br><small><strong>Cobrado</strong> ${ult ? fmtFecha(ult) + ' · ' : ''}${esc(metodosAbonos(n))}</small>`;
}

const origenTexto = (n) => (n.origen ? (n.origen.tipo === 'reparacion' ? 'Reparación ' : 'Presupuesto ') + numNota(n.origen.numero) : 'Manual');

// ===================== CREAR =====================
function notaVacia() {
  return { id: uid(), numero: siguienteNumeroNota(), fecha: hoyISO(), estado: 'abierta', vehiculoId: null, cliente: '', telefono: '', vehiculo: '', tecnico: '', notas: '', items: [lineaVacia()], pagos: [], creado: new Date().toISOString() };
}
const lineaVacia = () => ({ cant: 1, unidad: 'Und.', desc: '', sku: '', costo: NaN, pvp: NaN });

const notasDeOrigen = (tipo, id) => (db.notas || []).filter((n) => n.origen && ((n.origen.tipo === tipo && n.origen.id === id) || (tipo === 'reparacion' && n.origen.reparacionId === id)));

function abrirNotaNueva(base = {}) {
  notaEdit = { ...notaVacia(), ...base };
  notaDirty = true;
  pintarEditorNota();
  window.scrollTo(0, 0);
}

// Precio (PVP) de un ítem de reparación según su presupuesto de origen
function precioDesdePresupuesto(p, it) {
  if (!p) return NaN;
  const fuentes = [...(p.aprobacion?.items || []), ...(p.items || [])];
  const k = norm(it.desc).trim();
  const m = fuentes.find((x) => norm(x.desc).trim() === k && (x.sku || '') === (it.sku || '')) || fuentes.find((x) => norm(x.desc).trim() === k);
  return m && Number.isFinite(m.precio) ? m.precio : NaN;
}

function notaDesdeReparacion(r) {
  const p = r.presupuestoId && (db.presupuestos || []).find((x) => x.id === r.presupuestoId);
  const items = r.items.filter((it) => it.estado === 'aprobado' && it.desc).map((it) => ({
    cant: it.cant || 1, unidad: it.unidad || 'Und.', desc: it.desc, sku: it.sku || '',
    costo: it.unidad === 'M/o' ? 0 : NaN, pvp: precioDesdePresupuesto(p, it),
  }));
  abrirNotaNueva({
    vehiculoId: r.vehiculoId, cliente: r.cliente, telefono: r.telefono, vehiculo: r.vehiculo, tecnico: r.tecnico || '',
    origen: { tipo: 'reparacion', id: r.id, numero: r.numero, reparacionId: r.id },
    items: items.length ? items : [lineaVacia()],
  });
}

function notaDesdePresupuesto(p) {
  const base = p.aprobacion ? p.aprobacion.items.filter((it) => it.aprobado) : itemsUsados(p);
  const items = base.filter((it) => it.desc || Number.isFinite(it.precio)).map((it) => ({
    cant: it.cant || 1, unidad: it.unidad || 'Und.', desc: it.desc || '', sku: it.sku || '',
    costo: it.unidad === 'M/o' ? 0 : NaN, pvp: Number.isFinite(it.precio) ? it.precio : NaN,
  }));
  const rep = p.reparacionId && (db.reparaciones || []).find((r) => r.id === p.reparacionId);
  abrirNotaNueva({
    vehiculoId: p.vehiculoId, cliente: p.cliente, telefono: p.telefono, vehiculo: p.vehiculo,
    tecnico: rep?.tecnico || p.aprobacion?.tecnico || '',
    origen: { tipo: 'presupuesto', id: p.id, numero: p.numero, reparacionId: rep?.id || null },
    items: items.length ? items : [lineaVacia()],
  });
}

// Selector de reparación / presupuesto de origen
function elegirOrigen(tipo) {
  const esRep = tipo === 'reparacion';
  const fuente = esRep
    ? (db.reparaciones || []).filter((r) => vigente(r) && r.estado !== 'cancelado').sort((a, b) => (b.numero || 0) - (a.numero || 0))
    : (db.presupuestos || []).filter((p) => p.estado !== 'rechazado').sort((a, b) => (b.numero || 0) - (a.numero || 0));
  const fila = (x) => {
    const ya = notasDeOrigen(tipo, x.id);
    const estado = esRep ? ESTADOS_REP[x.estado] : ESTADOS_PRES[x.estado];
    return `<button type="button" class="nota-origen" data-orid="${x.id}" data-busca="${esc(norm([x.numero, x.cliente, x.vehiculo, x.tecnico].join(' ')))}">
      <strong>${esRep ? numRepV(x) : numPres(x.numero)}</strong> · ${fmtFecha(x.fecha)} · ${esc(x.cliente || '—')}<br>
      <small>${esc(x.vehiculo || '')} · ${esc(estado || '')}${esRep && x.tecnico ? ' · ' + esc(x.tecnico) : ''}${ya.length ? ` · <span class="aviso-nota">Ya tiene nota ${ya.map((n) => numNota(n.numero)).join(', ')}</span>` : ''}</small>
    </button>`;
  };
  abrirModal(`
    <h3>Nota de entrega desde ${esRep ? 'una reparación' : 'un presupuesto'}</h3>
    <p class="hint">Se copian los ítems ${esRep ? 'aprobados (con el PVP de su presupuesto si existe)' : 'aprobados (o todos si no está aprobado) con su precio'}. Luego completas costos y precios.</p>
    <input type="search" id="nt-or-buscar" placeholder="Buscar por número, cliente o vehículo…">
    <div id="nt-or-lista" class="nota-origenes">${fuente.map(fila).join('') || '<p class="vacio">No hay registros.</p>'}</div>
    <div class="actions"><button type="button" class="btn ghost" data-act="cerrar">Cancelar</button></div>`);
  $('#nt-or-buscar').oninput = (e) => {
    const q = norm(e.target.value).trim();
    $$('#nt-or-lista [data-orid]').forEach((b) => (b.hidden = q && !b.dataset.busca.includes(q)));
  };
  $('#nt-or-lista').onclick = async (e) => {
    const b = e.target.closest('[data-orid]'); if (!b) return;
    const x = fuente.find((y) => y.id === b.dataset.orid); if (!x) return;
    const ya = notasDeOrigen(tipo, x.id);
    cerrarModal();
    if (ya.length && !await confirmar(`Este registro ya tiene la nota de entrega ${ya.map((n) => numNota(n.numero)).join(', ')}. ¿Crear otra de todas formas?`)) return;
    if (esRep) notaDesdeReparacion(x); else notaDesdePresupuesto(x);
  };
}

// ===================== EDITOR =====================
const opcionesUnidad = (u) => [...new Set([...UNIDADES, u || 'Und.'])].map((x) => `<option ${x === u ? 'selected' : ''}>${esc(x)}</option>`).join('');
const decCampo = (x) => (Number.isFinite(x) ? r2(x).toFixed(2) : '');

// Mismo formato de documento que presupuestos/reparaciones, con la columna de costo
function filaNotaHTML(it, i) {
  return `<tr data-nl="${i}">
    <td class="col-cant">
      <input data-ni="cant" inputmode="decimal" value="${Number.isFinite(it.cant) ? fmtCant(it.cant) : ''}" aria-label="Cantidad">
      <select data-ni="unidad" aria-label="Tipo">${opcionesUnidad(it.unidad)}</select>
    </td>
    <td><div class="desc-con-lupa"><textarea data-ni="desc" rows="1" placeholder="Descripción del ítem" aria-label="Descripción">${esc(it.desc)}</textarea>${LUPA_LINEA}</div></td>
    <td class="col-sku"><input data-ni="sku" value="${esc(it.sku)}" placeholder="—" aria-label="SKU"></td>
    <td class="num">${esMO(it)
      ? `<input data-ni="costo" class="num costo-auto" value="${decCampo(costoUnit(it))}" placeholder="40 %" readonly tabindex="-1" title="Mano de obra: el costo es el 40 % del precio (pago al técnico)" aria-label="Costo unitario (40 % automático)">`
      : `<input data-ni="costo" class="num" inputmode="decimal" value="${decCampo(it.costo)}" placeholder="0.00" aria-label="Costo unitario">`}</td>
    <td class="num"><input data-ni="pvp" class="num" inputmode="decimal" value="${decCampo(it.pvp)}" placeholder="0.00" aria-label="Precio unitario"></td>
    <td class="num col-total">${fmtUSD(lineaPVP(it))}</td>
    <td class="col-quitar"><button type="button" class="btn tiny ghost" data-nt="quitar" title="Quitar línea">✕</button></td>
  </tr>`;
}

function filaNotaFijaHTML(it) {
  return `<tr><td>${fmtCant(it.cant)} ${esc(it.unidad)}</td><td>${esc(it.desc)}</td><td>${esc(it.sku)}</td>
    <td class="num">${Number.isFinite(costoUnit(it)) ? fmtUSD(costoUnit(it)) : '—'}</td><td class="num">${fmtUSD(n0(it.pvp))}</td><td class="num">${fmtUSD(lineaPVP(it))}</td><td></td></tr>`;
}

function sumasNotaHTML(n) {
  const t = totalesNota(n);
  return `<div><span>COSTO PRODUCTOS USD:</span><span>${fmtUSD(t.costo)}</span></div>
    ${t.mo ? `<div><span>COSTO M/O (TÉCNICO 40%):</span><span>${fmtUSD(t.comision)}</span></div>` : ''}
    <div><span>GANANCIA USD:</span><span class="${t.ganancia < 0 ? 'neg' : 'pos'}">${fmtUSD(t.ganancia)}</span></div>
    <div class="total"><span>TOTAL USD:</span><span>${fmtUSD(t.total)}</span></div>`;
}

function pintarEditorNota() {
  const cont = $('#tab-notas'); const n = notaEdit; if (!cont || !n) return;
  const cerrada = n.estado === 'cerrada';
  const existe = (db.notas || []).some((x) => x.id === n.id);
  const otro = n.tecnico && !tecnicos().includes(n.tecnico);
  const campo = (id, valor, extra = '') => (cerrada ? `<span>${esc(valor || '—')}</span>` : `<input id="${id}" value="${esc(valor)}" ${extra}>`);
  cont.innerHTML = `
    <div class="card pres-toolbar">
      <button class="btn ghost" data-nt="volver">← Notas de entrega</button>
      <span class="estado-nota ${n.estado}">${ESTADOS_NOTA[n.estado]}</span>
      <span class="spacer"></span>
      ${!n.origen?.reparacionId && !(typeof soloLectura === 'function' && soloLectura()) ? '<button class="btn ghost" data-nt="a-reparacion" title="Crear la reparación de este trabajo para que el cliente la vea en su historial">Guardar como reparación</button>' : ''}
      ${cerrada
        ? '<button class="btn danger" data-nt="eliminar">Eliminar</button><button class="btn ghost" data-nt="reabrir">Reabrir para corregir</button><button class="btn ghost" data-nt="pdf">⬇ PDF</button>'
        : `${existe ? '<button class="btn danger" data-nt="eliminar">Eliminar</button>' : ''}
           <button class="btn ghost" data-nt="pdf">⬇ PDF</button>
           <button class="btn ghost" data-nt="guardar">Guardar</button>
           <button class="btn primary" data-nt="cerrar">Cerrar nota y cobrar</button>`}
    </div>

    ${cerrada ? '' : `<div class="card pres-buscar">
      ${n.origen ? `<p class="hint u-m0-b8">Creada desde: <strong>${origenTexto(n)}</strong></p>` : ''}
      <input id="nt-buscar-veh" type="search" placeholder="Opcional: buscar cliente registrado por nombre, teléfono o placa para llenar sus datos…" autocomplete="off">
      <div id="nt-res-veh" class="picker-list"></div>
    </div>`}

    <div id="nota-editor">
    <form id="form-nota" class="doc doc-editor" autocomplete="off" onsubmit="return false">
      <div class="doc-head">
        <img class="doc-logo" src="img/logo.png" alt="Jacks">
        <div class="doc-empresa">
          <div class="doc-nombre">${EMPRESA.nombre}</div>
          <div>${EMPRESA.direccion}</div><div>Telf: ${EMPRESA.telefono}</div><div>R.I.F: ${EMPRESA.rif}</div>
        </div>
      </div>
      <div class="doc-numero">NOTA DE ENTREGA ${numNota(n.numero)}</div>

      <div class="doc-box">
        <div class="doc-fila2">
          <label>CLIENTE: ${campo('nt-cliente', n.cliente, 'placeholder="Nombre"')}</label>
          <label class="r">FECHA: ${cerrada ? `<span>${fmtFecha(n.fecha)}</span>` : `<input id="nt-fecha" type="date" value="${n.fecha}">`}</label>
        </div>
        <div class="doc-fila2">
          <label>TELÉFONO: ${campo('nt-telefono', n.telefono, 'placeholder="0414-1234567" inputmode="tel"')}</label>
          <label class="r">VEHÍCULO: ${campo('nt-vehiculo', n.vehiculo, 'placeholder="Marca, modelo, placa"')}</label>
        </div>
        <div class="doc-fila2 doc-fila-opc">
          <label>TÉCNICO: ${cerrada ? `<span>${esc(n.tecnico || '—')}</span>` : `<select id="nt-tecnico">${opcionesTecnico(n.tecnico).replace('>Selecciona…<', '>Sin técnico (solo venta)<')}</select>
            <input id="nt-tecnico-otro" value="${otro ? esc(n.tecnico) : ''}" placeholder="Nombre" ${otro ? '' : 'hidden'}>`}</label>
          <label class="r">N° NOTA: ${cerrada ? `<span>${n.numero}</span>` : `<input id="nt-numero" inputmode="numeric" value="${n.numero}" class="u-maxw90">`}</label>
        </div>
      </div>

      <table class="doc-items nota-doc-items">
        <thead><tr><th>CANTIDAD</th><th>DESCRIPCIÓN</th><th>SKU</th><th class="num">COSTO USD</th><th class="num">PRECIO USD</th><th class="num">TOTAL USD</th><th></th></tr></thead>
        <tbody id="nt-lineas">${cerrada ? itemsNota(n).map(filaNotaFijaHTML).join('') : n.items.map(filaNotaHTML).join('')}</tbody>
      </table>
      ${cerrada ? '' : `<p id="nt-aviso-costo" class="aviso-costo" role="alert" hidden></p>
      <div class="doc-add">
        <button type="button" class="btn small ghost" data-nt="linea">+ Agregar línea</button>
        <button type="button" class="btn small ghost" data-nt="aceite">+ Aceite de motor</button>
        <small class="hint">Tipo <strong>M/o</strong> = mano de obra: solo pon el precio, el costo es el 40 % automático para el técnico. Sin M/o (solo venta) no hace falta técnico. Pulsa <strong>Enter</strong> para agregar otra línea.</small>
      </div>`}

      <div class="doc-totales">
        <div>TOTAL DE ITEMS: <span id="nt-nitems">${itemsNota(n).length}</span></div>
        <div class="doc-sumas" id="nt-sumas">${sumasNotaHTML(n)}</div>
      </div>

      ${cerrada ? `<div class="doc-obs">
        <div class="lbl">Forma de pago · cerrada el ${fmtFecha(n.fechaCierre)}${n.cerradoPor ? ' por ' + esc(n.cerradoPor) : ''}</div>
        <div class="obs-texto">${n.pagos.map((p) => `${esc(nombreMetodo(p.metodo))}: <strong>${fmtUSD(p.monto)} USD</strong>${esc(detalleBs(p))}${p.ref ? ' · Ref. ' + esc(p.ref) : ''}`).join('<br>')}
        ${creditoNota(n) > 0 ? `<br><span class="hint">Abonado ${fmtUSD(totalAbonos(n))} USD${totalAbonos(n) > 0 ? ` (${esc(metodosAbonos(n))})` : ''} · ${pendienteNota(n) > 0 ? `<strong class="neg">pendiente ${fmtUSD(pendienteNota(n))} USD</strong> (en Cuentas por cobrar)` : '<strong class="pos">crédito pagado</strong>'}</span>` : ''}</div>
      </div>` : ''}
      <div class="doc-obs">
        <div class="lbl">Notas internas (no salen en el PDF)</div>
        ${cerrada ? `<div class="obs-texto">${esc(n.notas || '—').replace(/\n/g, '<br>')}</div>` : `<textarea id="nt-notas" rows="3" placeholder="Opcional">${esc(n.notas)}</textarea>`}
      </div>
    </form>
    </div>`;
  $$('#nt-lineas textarea[data-ni="desc"]').forEach(autoAltura);
  revisarCostosNota(true);
}

function leerEditorNota() {
  const n = notaEdit; if (!n || n.estado === 'cerrada' || !$('#form-nota')) return;
  const num = parseInt(soloDigitos($('#nt-numero').value), 10);
  if (num > 0) n.numero = num;
  n.fecha = $('#nt-fecha').value || n.fecha;
  const t = $('#nt-tecnico').value;
  n.tecnico = t === '__otro' ? $('#nt-tecnico-otro').value.trim() : t;
  n.cliente = $('#nt-cliente').value.trim();
  n.telefono = $('#nt-telefono').value.trim();
  n.vehiculo = $('#nt-vehiculo').value.trim();
  n.notas = $('#nt-notas').value;
  n.items = $$('#nt-lineas tr[data-nl]').map((tr) => {
    const g = (k) => tr.querySelector(`[data-ni="${k}"]`).value;
    const cant = parseDec(g('cant'));
    // El aceite de motor no toma 1 por defecto: los litros se escriben siempre
    const sinCant = typeof aceiteDeLinea === 'function' && aceiteDeLinea(g('desc')) ? 0 : 1;
    const it = { cant: Number.isFinite(cant) ? cant : sinCant, unidad: g('unidad') || 'Und.', desc: g('desc').trim(), sku: g('sku').trim(), costo: parseDec(g('costo')), pvp: parseDec(g('pvp')) };
    if (esMO(it)) it.costo = Number.isFinite(it.pvp) ? costoUnit(it) : NaN; // 40 % automático
    return it;
  });
}

function actualizarTotalesNota() {
  leerEditorNota();
  $$('#nt-lineas tr[data-nl]').forEach((tr, i) => {
    const it = notaEdit.items[i];
    tr.querySelector('.col-total').textContent = fmtUSD(lineaPVP(it));
    const c = tr.querySelector('[data-ni="costo"]');
    // Al pasar a M/o o salir de ella, se cambia el campo de costo (automático / manual)
    if (esMO(it) !== c.classList.contains('costo-auto')) {
      if (!esMO(it)) it.costo = NaN;
      c.closest('td').outerHTML = filaNotaHTML(it, i).match(/<td class="num">[\s\S]*?<\/td>/)[0];
    } else if (esMO(it)) c.value = decCampo(costoUnit(it));
  });
  $('#nt-nitems').textContent = itemsNota(notaEdit).length;
  $('#nt-sumas').innerHTML = sumasNotaHTML(notaEdit);
}

// Aviso al momento: costo mayor que el PVP en una línea. "mostrar" = false solo quita las
// marcas ya corregidas (mientras se escribe no se avisa a medio número).
function revisarCostosNota(mostrar = true) {
  const aviso = $('#nt-aviso-costo'); if (!aviso || !notaEdit) return;
  const malas = [];
  $$('#nt-lineas tr[data-nl]').forEach((tr, i) => {
    const it = notaEdit.items[i]; if (!it) return;
    const mal = !esMO(it) && Number.isFinite(it.costo) && Number.isFinite(it.pvp) && it.costo > it.pvp;
    const marcada = tr.classList.contains('linea-perdida');
    if (mal && (mostrar || marcada)) malas.push(it);
    const marcar = mal && (mostrar || marcada);
    tr.classList.toggle('linea-perdida', marcar);
    tr.querySelectorAll('[data-ni="costo"], [data-ni="pvp"]').forEach((x) => x.setAttribute('aria-invalid', String(marcar)));
  });
  aviso.hidden = !malas.length;
  aviso.textContent = malas.length
    ? `⚠ El costo no puede ser mayor que el precio de venta: ${malas.map((it) => `«${it.desc || 'línea sin descripción'}» (costo ${fmtUSD(it.costo)} > PVP ${fmtUSD(it.pvp)})`).join('; ')}. Corrígelo antes de guardar o ver el PDF.`
    : '';
}

function validarNota(n) {
  if (!(n.numero > 0)) return 'Indica el número de la nota.';
  if ((db.notas || []).some((x) => x.id !== n.id && x.numero === n.numero)) return `Ya existe la nota de entrega ${numNota(n.numero)}. Usa otro número.`;
  if (!itemsNota(n).length) return 'Agrega al menos un ítem.';
  const sinLitros = itemsNota(n).filter((it) => typeof aceiteDeLinea === 'function' && aceiteDeLinea(it.desc) && !(it.cant > 0));
  if (sinLitros.length) return `Indica cuántos litros lleva: ${sinLitros.map((it) => it.desc).join(', ')}.`;
  // Un costo mayor que el precio de venta es casi siempre un error de tipeo: se bloquea
  const perdida = itemsNota(n).filter((it) => !esMO(it) && Number.isFinite(it.costo) && Number.isFinite(it.pvp) && it.costo > it.pvp);
  if (perdida.length) {
    return `El costo no puede ser mayor que el PVP. Revisa: ${perdida.map((it) => `«${it.desc || 'línea sin descripción'}» (costo ${fmtUSD(it.costo)} > PVP ${fmtUSD(it.pvp)})`).join('; ')}.`;
  }
  return '';
}

// Al cerrar la nota de entrega de una reparación, la reparación pasa a "Culminado" sola
// (vehículo entregado), con el N° de esta nota. Solo si sigue en proceso y es la versión vigente.
function culminarReparacionDeNota(n) {
  const rid = n?.origen?.reparacionId;
  if (!rid || n.estado !== 'cerrada') return false;
  const r = (db.reparaciones || []).find((x) => x.id === rid);
  if (!r || r.estado !== 'en_proceso' || (typeof vigente === 'function' && !vigente(r))) return false;
  Object.assign(r, {
    estado: 'culminado',
    notaEntrega: String(r.notaEntrega || '').trim() || String(n.numero),
    fechaCierre: n.fechaCierre || hoyISO(),
    cerradoPor: quienSoy() || n.cerradoPor || '',
    actualizado: new Date().toISOString(),
  });
  return true;
}
// Notas ya cerradas cuya reparación quedó en proceso (cerradas antes de existir esta regla)
function culminarReparacionesPendientes() {
  const cambio = (db.notas || []).filter((n) => n.estado === 'cerrada').map(culminarReparacionDeNota).some(Boolean);
  if (cambio && typeof guardar === 'function') guardar();
  return cambio;
}

// Nota de entrega manual → reparación: crea la reparación con los ítems de la nota, enlazada a
// ella (y a su vehículo), para que el cliente la vea en su historial. Si la nota ya está
// cerrada, la reparación nace culminada con el N° de esta nota.
async function guardarNotaComoReparacion() {
  if (!notaEdit || notaEdit.origen?.reparacionId) return;
  const abierta = notaEdit.estado !== 'cerrada';
  if (abierta) leerEditorNota();
  const n = notaEdit;
  if (!n.vehiculoId) { await avisar('Elige primero el vehículo de la nota (con el buscador de cliente o vehículo). La reparación se guarda en el historial de ese vehículo y así el cliente la puede ver.'); return; }
  if (!itemsNota(n).length) { await avisar('Agrega al menos un ítem a la nota antes de guardarla como reparación.'); return; }
  if (typeof siguienteNumeroRep !== 'function') return;
  const numero = siguienteNumeroRep();
  if (!await confirmar(`¿Guardar esta nota como la reparación ${numRep(numero)}?\n\nSe crea con sus ${itemsNota(n).length} ítem(s), queda enlazada a esta nota de entrega y el cliente la verá en el historial de su vehículo.${abierta ? '' : '\n\nComo la nota ya está cerrada, la reparación queda culminada.'}`)) return;
  if (abierta && !(await guardarNota(true, false))) return; // guarda la nota primero (valida costos, litros…)
  const ahora = new Date().toISOString();
  const rep = {
    id: uid(), numero, version: 1, fecha: n.fecha || hoyISO(), tipo: 'reparacion', tecnico: n.tecnico || '', notas: '',
    notaEntrega: String(n.numero), estado: abierta ? 'en_proceso' : 'culminado',
    presupuestoId: null, presupuestoNumero: 0, vehiculoId: n.vehiculoId, cliente: n.cliente || '', telefono: n.telefono || '', vehiculo: n.vehiculo || '',
    items: itemsNota(n).map((it) => ({ cant: it.cant, unidad: it.unidad, desc: it.desc, sku: it.sku || '', estado: 'aprobado' })),
    desdeNotaId: n.id, creado: ahora, actualizado: ahora,
  };
  if (!abierta) Object.assign(rep, { fechaCierre: n.fechaCierre || hoyISO(), cerradoPor: quienSoy() || n.cerradoPor || '' });
  if (!db.reparaciones) db.reparaciones = [];
  db.reparaciones.push(rep);
  const origen = { tipo: 'reparacion', id: rep.id, numero: rep.numero, reparacionId: rep.id };
  const guardada = db.notas.find((x) => x.id === n.id); if (guardada) { guardada.origen = origen; guardada.numAnotado = n.numero; }
  notaEdit.origen = { ...origen }; notaEdit.numAnotado = n.numero;
  notaDirty = false;
  await guardar();
  pintarEditorNota();
  toast(`Reparación ${numRep(rep.numero)} creada desde la nota ${numNota(n.numero)}${abierta ? '' : ' (culminada)'}`);
}

// Agrega una línea de aceite de motor elegida del catálogo (en litros; la cantidad se escribe después)
async function agregarAceiteNota() {
  const a = await elegirAceiteCatalogo(); if (!a) return;
  leerEditorNota();
  const nueva = { ...lineaVacia(), cant: NaN, unidad: 'Lts.', desc: textoLineaAceite(a) };
  const ultima = notaEdit.items.at(-1);
  if (ultima && !ultima.desc && !Number.isFinite(ultima.pvp)) notaEdit.items[notaEdit.items.length - 1] = nueva; else notaEdit.items.push(nueva);
  notaDirty = true; pintarEditorNota();
  const c = $$('#nt-lineas [data-ni="cant"]').at(-1);
  if (c) { c.value = ''; c.focus(); }
  toast('Escribe cuántos litros lleva, su costo y su precio');
}

// Copia de trabajo (los costos/PVP vacíos se guardan como null y en pantalla son NaN)
function clonarNota(n) {
  const c = JSON.parse(JSON.stringify(n));
  c.items.forEach((it) => { if (it.costo === null) it.costo = NaN; if (it.pvp === null) it.pvp = NaN; });
  return c;
}

async function guardarNota(silencioso = false, leer = true) {
  if (leer) leerEditorNota();
  const n = notaEdit;
  const err = validarNota(n); if (err) { await avisar(err); return false; }
  n.items = itemsNota(n);
  n.actualizado = new Date().toISOString();
  anotarEnReparacion(n); // el N° de la nota queda en el campo "Nota de entrega" de su reparación
  const i = db.notas.findIndex((x) => x.id === n.id);
  const copia = clonarNota(n);
  if (i >= 0) db.notas[i] = copia; else db.notas.push(copia);
  notaEdit = clonarNota(copia);
  notaDirty = false;
  await guardar();
  if (!silencioso) toast(`Nota ${numNota(n.numero)} guardada`);
  if (typeof asegurarCambioAceite === 'function') {
    await asegurarCambioAceite({ docId: copia.id, items: copia.items, vehiculoId: copia.vehiculoId, etiqueta: `nota de entrega ${numNota(copia.numero)}`, fecha: copia.fecha });
  }
  return true;
}

// ---------- Cerrar: métodos de pago obligatorios ----------
function ultimoMetodo() { try { const m = localStorage.getItem(METODO_KEY); return METODOS_PAGO.some((x) => x.id === m) ? m : METODOS_PAGO[0].id; } catch { return METODOS_PAGO[0].id; } }

async function cerrarNota() {
  leerEditorNota();
  const n = notaEdit;
  const err = validarNota(n); if (err) { await avisar(err); return; }
  const t = totalesNota(n);
  if (!(t.total > 0)) { await avisar('El total de la nota debe ser mayor que 0 para cerrarla.'); return; }
  const sinPvp = itemsNota(n).filter((it) => !Number.isFinite(it.pvp)).length;
  if (sinPvp) { await avisar(`Hay ${sinPvp} línea(s) sin PVP. Completa el precio de venta antes de cerrar.`); return; }
  // El técnico solo es obligatorio si la nota tiene mano de obra (una venta sola no lo necesita)
  if (t.mo && !n.tecnico) { await avisar('Esta nota tiene mano de obra (M/o): elige el técnico que la hizo para asignarle su 40 %. Si es solo venta, quita las líneas M/o.'); $('#nt-tecnico')?.focus(); return; }
  const sinCosto = itemsNota(n).filter((it) => !esMO(it) && !Number.isFinite(it.costo)).length;
  if (sinCosto && !await confirmar(`Hay ${sinCosto} línea(s) sin costo: se tomará costo 0 y la ganancia será todo el PVP. ¿Continuar?`)) return;
  const previos = n.pagosPrevios?.length ? n.pagosPrevios : [{ metodo: ultimoMetodo(), monto: t.total, ref: '' }];
  let pagos = previos.map((p) => ({ ...p }));
  let tasaDia = tasaGuardada();
  // Pagos en bolívares: monto en Bs y tasa (Bs por 1 USD); el equivalente en USD se calcula solo
  pagos.forEach((p) => { if (esMetodoBs(p.metodo) && !Number.isFinite(p.tasa) && tasaDia) { p.tasa = tasaDia; p.montoBs = r2(n0(p.monto) * tasaDia); } });
  const filaPago = (p, i) => `<div class="pago-fila ${esMetodoBs(p.metodo) ? 'con-bs' : ''}" data-pi="${i}">
      <select data-pg="metodo" aria-label="Método de pago">${METODOS_CIERRE.map((m) => `<option value="${m.id}" ${m.id === p.metodo ? 'selected' : ''}>${esc(m.n)}</option>`).join('')}</select>
      <input data-pg="monto" inputmode="decimal" value="${esc(fmtCampo(p.monto))}" aria-label="Monto USD" placeholder="Monto USD">
      <input data-pg="ref" value="${esc(p.ref || '')}" placeholder="Referencia (opcional)" aria-label="Referencia">
      ${pagos.length > 1 ? '<button type="button" class="btn tiny ghost" data-pg="quitar" title="Quitar">✕</button>' : '<span></span>'}
      ${esMetodoBs(p.metodo) ? `<div class="pago-bs">
        <label>Monto en Bs<input data-pg="bs" inputmode="decimal" value="${Number.isFinite(p.montoBs) ? esc(fmtBs(p.montoBs)) : ''}" placeholder="Ej: 116.230,00"></label>
        <label>Tasa (Bs por 1 USD)<input data-pg="tasa" inputmode="decimal" value="${Number.isFinite(p.tasa) ? esc(fmtBs(p.tasa)) : ''}" placeholder="Ej: 929,84"></label>
        <button type="button" class="btn small ghost" data-pg="bcv" title="Traer la tasa oficial del BCV de hoy">Tasa BCV</button>
      </div>` : ''}
    </div>`;
  const pintar = () => {
    $('#pagos-lista').innerHTML = pagos.map(filaPago).join('');
    estado();
  };
  const leer = () => {
    pagos = $$('#pagos-lista .pago-fila').map((f, i) => {
      const p = { metodo: f.querySelector('[data-pg="metodo"]').value, monto: parseDec(f.querySelector('[data-pg="monto"]').value), ref: f.querySelector('[data-pg="ref"]').value.trim() };
      if (esMetodoBs(p.metodo)) {
        const bs = f.querySelector('[data-pg="bs"]'), ta = f.querySelector('[data-pg="tasa"]');
        p.montoBs = bs ? parseBs(bs.value) : pagos[i]?.montoBs;
        p.tasa = ta ? parseBs(ta.value) : (pagos[i]?.tasa ?? tasaDia);
      }
      return p;
    });
  };
  // Diferencia de céntimos por el redondeo de la conversión Bs → USD (se absorbe en el pago en Bs)
  const TOLERANCIA_BS = 0.05;
  const hayBs = () => pagos.some((p) => esMetodoBs(p.metodo) && Number.isFinite(p.montoBs));
  const estado = () => {
    const suma = r2(pagos.reduce((a, p) => a + n0(p.monto), 0));
    const falta = r2(t.total - suma);
    const el = $('#pagos-estado');
    const redondeo = Math.abs(falta) >= 0.005 && Math.abs(falta) <= TOLERANCIA_BS && hayBs();
    el.className = 'pagos-estado ' + (Math.abs(falta) < 0.005 || redondeo ? 'ok' : 'mal');
    el.textContent = Math.abs(falta) < 0.005 ? `✓ Pagos completos: ${fmtUSD(suma)} USD`
      : redondeo ? `✓ Pagos completos (se ajustan ${fmtUSD(Math.abs(falta))} USD de redondeo de la tasa)`
        : falta > 0 ? `Falta asignar ${fmtUSD(falta)} USD (pagado ${fmtUSD(suma)} de ${fmtUSD(t.total)})` : `Sobran ${fmtUSD(-falta)} USD: los pagos superan el total`;
  };
  // Recalcula una fila en Bs según el campo que se editó
  const recalcularBs = (fila, campo) => {
    const i = Number(fila.dataset.pi); const p = pagos[i]; if (!p || !esMetodoBs(p.metodo)) return;
    const usd = fila.querySelector('[data-pg="monto"]'), bs = fila.querySelector('[data-pg="bs"]');
    if (campo === 'bs') fila.dataset.bsManual = '1';
    if (campo === 'monto') delete fila.dataset.bsManual;
    if (campo === 'tasa' && p.tasa > 0) { tasaDia = p.tasa; guardarTasa(p.tasa); }
    if (!(p.tasa > 0)) return;
    // Bs escrito a mano → se calcula el USD; si no, el USD manda y se calculan los Bs
    const desdeBs = campo === 'bs' || (campo === 'tasa' && fila.dataset.bsManual === '1');
    if (desdeBs && Number.isFinite(p.montoBs)) { p.monto = r2(p.montoBs / p.tasa); usd.value = fmtCampo(p.monto); }
    else if (Number.isFinite(p.monto)) { p.montoBs = r2(p.monto * p.tasa); bs.value = fmtBs(p.montoBs); }
  };
  abrirModal(`
    <h3>Cerrar nota ${numNota(n.numero)}</h3>
    <p>Total a cobrar: <strong>${fmtUSD(t.total)} USD</strong></p>
    <p class="hint">Indica cómo pagó el cliente. Para un pago combinado pulsa "Añadir método de pago": los montos deben sumar el total. Lo que el cliente queda debiendo va con «Crédito» y pasa a Cuentas por cobrar.</p>
    <div id="pagos-lista"></div>
    <button type="button" class="btn small ghost" id="pago-anadir">+ Añadir método de pago</button>
    <p id="pagos-estado" class="pagos-estado"></p>
    <div class="actions"><button type="button" class="btn ghost" data-act="cerrar">Cancelar</button><button type="button" class="btn primary" id="pago-confirmar">Cerrar nota</button></div>`);
  pintar();
  // La última línea toma lo que falta (se puede editar igual)
  const completarUltima = (idx) => {
    if (pagos.length < 2 || idx === pagos.length - 1) return;
    const otros = pagos.slice(0, -1).reduce((a, p) => a + n0(p.monto), 0);
    const ult = pagos[pagos.length - 1];
    ult.monto = Math.max(0, r2(t.total - otros));
    const filaUlt = $$('#pagos-lista .pago-fila').at(-1);
    filaUlt.querySelector('[data-pg="monto"]').value = fmtCampo(ult.monto);
    recalcularBs(filaUlt, 'monto');
  };
  $('#pagos-lista').addEventListener('input', (e) => {
    const campo = e.target.dataset.pg;
    if (!['monto', 'bs', 'tasa', 'ref'].includes(campo)) return;
    leer();
    const fila = e.target.closest('.pago-fila');
    const idx = Number(fila?.dataset.pi);
    if (campo !== 'ref') recalcularBs(fila, campo);
    if (campo === 'monto' || campo === 'bs') completarUltima(idx);
    estado();
  });
  // Al cambiar el método se repinta (aparecen o se ocultan los campos de Bs)
  $('#pagos-lista').addEventListener('change', (e) => {
    leer();
    if (e.target.dataset.pg === 'metodo') {
      const p = pagos[Number(e.target.closest('.pago-fila').dataset.pi)];
      if (esMetodoBs(p.metodo)) { p.tasa = Number.isFinite(p.tasa) ? p.tasa : tasaDia; p.montoBs = p.tasa > 0 && Number.isFinite(p.monto) ? r2(p.monto * p.tasa) : NaN; }
      pintar();
      if (esMetodoBs(p.metodo) && !(p.tasa > 0)) traerBCV(e.target.closest('.pago-fila'));
      return;
    }
    estado();
  });
  // Tasa oficial del BCV (se puede corregir a mano)
  const traerBCV = async (fila) => {
    const b = fila?.querySelector('[data-pg="bcv"]'); if (b) { b.disabled = true; b.textContent = 'Buscando…'; }
    const tasa = await tasaBCV();
    if (b) { b.disabled = false; b.textContent = 'Tasa BCV'; }
    if (!tasa) { toast('No se pudo obtener la tasa BCV. Escríbela a mano.'); fila?.querySelector('[data-pg="tasa"]')?.focus(); return; }
    const filaActual = $$('#pagos-lista .pago-fila')[Number(fila.dataset.pi)]; if (!filaActual?.querySelector('[data-pg="tasa"]')) return;
    filaActual.querySelector('[data-pg="tasa"]').value = fmtBs(tasa);
    leer(); recalcularBs(filaActual, 'tasa'); estado();
    toast(`Tasa BCV: ${fmtBs(tasa)} Bs por USD`);
  };
  $('#pagos-lista').addEventListener('click', (e) => {
    if (e.target.dataset.pg === 'bcv') { traerBCV(e.target.closest('.pago-fila')); return; }
    if (e.target.dataset.pg !== 'quitar') return;
    leer(); pagos.splice(Number(e.target.closest('.pago-fila').dataset.pi), 1); pintar();
  });
  // Si ya hay una línea en Bs sin tasa, se trae la del BCV al abrir
  const primeraBs = pagos.findIndex((p) => esMetodoBs(p.metodo) && !(p.tasa > 0));
  if (primeraBs >= 0) traerBCV($$('#pagos-lista .pago-fila')[primeraBs]);
  $('#pago-anadir').onclick = () => {
    leer();
    const suma = pagos.reduce((a, p) => a + n0(p.monto), 0);
    const usados = new Set(pagos.map((p) => p.metodo));
    const metodo = (METODOS_PAGO.find((m) => !usados.has(m.id)) || METODOS_PAGO[0]).id;
    const nuevo = { metodo, monto: Math.max(0, r2(t.total - suma)), ref: '' };
    if (esMetodoBs(metodo)) { nuevo.tasa = tasaDia; nuevo.montoBs = tasaDia > 0 ? r2(nuevo.monto * tasaDia) : NaN; }
    pagos.push(nuevo);
    pintar();
    $$('#pagos-lista [data-pg="monto"]').at(-1).focus();
  };
  $('#pago-confirmar').onclick = async () => {
    leer();
    if (pagos.some((p) => !Number.isFinite(p.monto) || p.monto <= 0)) { await avisar('Cada método de pago debe tener un monto mayor que 0 (quita las líneas que no uses).'); return; }
    const malBs = pagos.find((p) => esMetodoBs(p.metodo) && (!(p.tasa > 0) || !(p.montoBs > 0)));
    if (malBs) { await avisar(`Para el pago en ${nombreMetodo(malBs.metodo)} escribe el monto en Bs y la tasa (Bs por 1 USD), o pulsa "Tasa BCV".`); return; }
    let suma = r2(pagos.reduce((a, p) => a + p.monto, 0));
    // Redondeo de la tasa: unos céntimos de diferencia se ajustan en el pago en Bs
    const dif = r2(t.total - suma);
    if (Math.abs(dif) >= 0.005 && Math.abs(dif) <= TOLERANCIA_BS && hayBs()) {
      const pBs = pagos.find((p) => esMetodoBs(p.metodo) && Number.isFinite(p.montoBs));
      pBs.monto = r2(pBs.monto + dif); suma = r2(suma + dif);
    }
    if (Math.abs(suma - t.total) >= 0.005) { await avisar(`Los pagos suman ${fmtUSD(suma)} USD y el total es ${fmtUSD(t.total)} USD. Deben coincidir.`); return; }
    // A crédito: hace falta saber a quién se le cobra, y no puede quedar por debajo de lo ya abonado
    const credito = r2(pagos.filter((p) => esCredito(p.metodo)).reduce((a, p) => a + p.monto, 0));
    if (credito > 0 && !String(n.cliente || '').trim()) { await avisar('Para cerrar a crédito la nota necesita el nombre del cliente (aparecerá así en Cuentas por cobrar). Escríbelo o elige el vehículo y vuelve a cerrar.'); return; }
    const yaAbonado = totalAbonos(n);
    if (yaAbonado > credito + 0.005) { await avisar(`Esta nota ya tiene abonos por ${fmtUSD(yaAbonado)} USD. La parte a crédito no puede ser menor que eso (ahora es ${fmtUSD(credito)} USD).`); return; }
    // Unir líneas repetidas del mismo método
    const unidos = [];
    pagos.forEach((p) => {
      const u = unidos.find((x) => x.metodo === p.metodo);
      if (u) {
        u.monto = r2(u.monto + p.monto); if (p.ref) u.ref = [u.ref, p.ref].filter(Boolean).join(' / ');
        if (Number.isFinite(p.montoBs)) { u.montoBs = r2(n0(u.montoBs) + p.montoBs); u.tasa = r2(u.montoBs / u.monto * 100) / 100; }
      } else unidos.push({ ...p, monto: r2(p.monto) });
    });
    unidos.forEach((p) => { if (!esMetodoBs(p.metodo)) { delete p.montoBs; delete p.tasa; } });
    cerrarModal();
    const ultimo = unidos.find((p) => !esCredito(p.metodo));
    if (ultimo) try { localStorage.setItem(METODO_KEY, ultimo.metodo); } catch { /* sin almacenamiento */ }
    n.items.forEach((it) => { if (esMO(it)) it.costo = costoUnit(it); else if (!Number.isFinite(it.costo)) it.costo = 0; });
    Object.assign(n, { estado: 'cerrada', pagos: unidos, fechaCierre: hoyISO(), cerradoEn: new Date().toISOString(), cerradoPor: quienSoy() });
    delete n.pagosPrevios;
    anotarEnReparacion(n);
    const repCulminada = culminarReparacionDeNota(n);
    if (repCulminada) toast(`Reparación ${typeof numRep === 'function' ? numRep(n.origen.numero) : n.origen.numero} marcada como culminada`);
    if (await guardarNota(true)) toast(`Nota ${numNota(n.numero)} cerrada · ${unidos.map((p) => nombreMetodo(p.metodo) + ' ' + fmtUSD(p.monto)).join(' + ')}${credito > 0 ? ' · queda en Cuentas por cobrar' : ''}`);
  };
}

// Coloca el N° de esta nota en el campo "Nota de entrega" de la reparación de origen.
// Solo si está vacío o tiene el número que esta misma nota anotó antes (si se cambió el N°
// de la nota, se actualiza); un número escrito a mano en la reparación no se pisa.
function anotarEnReparacion(n) {
  const rid = n.origen?.reparacionId; if (!rid || !(n.numero > 0)) return false;
  const r = (db.reparaciones || []).find((x) => x.id === rid); if (!r) return false;
  const actual = String(r.notaEntrega || '').trim();
  const nuevo = String(n.numero);
  if (actual === nuevo) { n.numAnotado = n.numero; return false; }
  if (actual && actual !== String(n.numAnotado || '')) return false;
  r.notaEntrega = nuevo;
  r.actualizado = new Date().toISOString();
  n.numAnotado = n.numero;
  // Si la reparación está abierta en pantalla, se actualiza también ahí
  if (typeof repEdit !== 'undefined' && repEdit && repEdit.id === rid) {
    repEdit.notaEntrega = nuevo;
    const inp = document.getElementById('rep-nota-entrega'); if (inp) inp.value = nuevo;
  }
  return true;
}

// Desde un presupuesto o una reparación: abre en "Notas de entrega" una nota nueva con sus
// ítems, o la nota que ya tenga ese trabajo.
async function enviarANotaEntrega(tipo, doc) {
  if (!doc) return;
  const esRep = tipo === 'reparacion';
  const ya = notasDeTrabajo(tipo, doc);
  let existente = null;
  if (ya.length) {
    const ult = ya.sort((a, b) => (b.numero || 0) - (a.numero || 0))[0];
    const crear = await confirmar(`Este trabajo ya tiene la nota de entrega ${ya.map((n) => numNota(n.numero)).join(', ')}. ¿Abrirla o crear otra nota?`, { titulo: 'Nota de entrega', si: 'Crear otra', no: `Abrir ${numNota(ult.numero)}` });
    if (!crear) existente = ult;
  }
  if (notaDirty && notaEdit && !await confirmarSinGuardar()) return;
  notaDirty = false; notaEdit = null;
  $('.tab[data-tab="notas"]').click();
  if (existente) { notaEdit = clonarNota(existente); notaDirty = false; pintarEditorNota(); window.scrollTo(0, 0); return; }
  if (esRep) notaDesdeReparacion(doc); else notaDesdePresupuesto(doc);
  toast(`Nota de entrega creada desde ${esRep ? 'la reparación ' + numRep(doc.numero) : 'el presupuesto ' + numPres(doc.numero)}. Completa costos y precios y guárdala.`);
}
// Notas de entrega de un trabajo (sin repetir): las de la reparación, o las del presupuesto y su reparación
const notasDeTrabajo = (tipo, doc) => [...new Map((tipo === 'reparacion' ? notasDeOrigen('reparacion', doc.id)
  : [...notasDeOrigen('presupuesto', doc.id), ...(doc.reparacionId ? notasDeOrigen('reparacion', doc.reparacionId) : [])]).map((n) => [n.id, n])).values()];

async function reabrirNota() {
  const n = notaEdit;
  const ab = totalAbonos(n);
  if (!await confirmar(`¿Reabrir la nota ${numNota(n.numero)} para corregirla?\n\nSus pagos${ab ? ` y sus abonos (${fmtUSD(ab)} USD)` : ''} se quitan de las cuentas hasta que la vuelvas a cerrar.${ab ? ' Los abonos se conservan.' : ''}`)) return;
  Object.assign(n, { estado: 'abierta', pagosPrevios: n.pagos, pagos: [], fechaCierre: null, cerradoEn: '', cerradoPor: '' });
  await guardarNota(true, false);
  notaDirty = true; pintarEditorNota();
  toast('Nota reabierta');
}

// Elimina una nota (abierta o cerrada). Si estaba cerrada, sus pagos salen de las cuentas
// y deja de contar en el resumen y en el pago de los técnicos.
async function eliminarNota(nota = notaEdit) {
  const n = nota; if (!n) return;
  const aviso = n.estado === 'cerrada'
    ? `¿Eliminar la nota de entrega ${numNota(n.numero)}?\n\nEstá cerrada: sus pagos (${fmtUSD(totalesNota(n).total)} USD)${totalAbonos(n) ? ` y sus abonos (${fmtUSD(totalAbonos(n))} USD)` : ''} se quitarán de las cuentas y dejará de contar en el resumen y en el pago de los técnicos.\nNo se puede deshacer.`
    : `¿Eliminar la nota de entrega ${numNota(n.numero)}? No se puede deshacer.`;
  if (!await confirmar(aviso)) return;
  db.notas = db.notas.filter((x) => x.id !== n.id);
  // Si se anotó su número en una reparación que sigue abierta, se libera
  const r = n.origen?.reparacionId && (db.reparaciones || []).find((x) => x.id === n.origen.reparacionId);
  if (r && !esCerrada(r) && r.notaEntrega === String(n.numero)) { r.notaEntrega = ''; r.actualizado = new Date().toISOString(); }
  if (notaEdit?.id === n.id) { notaEdit = null; notaDirty = false; }
  await guardar();
  toast('Nota eliminada');
}

async function volverListaNotas() {
  if (notaDirty && notaEdit?.estado !== 'cerrada' && !await confirmarSinGuardar()) return;
  notaEdit = null; notaDirty = false; pintarNotas(); window.scrollTo(0, 0);
}

// ---------- PDF para el cliente (sin costos) ----------
function docNotaHTML(n) {
  const its = itemsNota(n); const t = totalesNota(n);
  return `<div class="doc doc-print">
    <div class="doc-head">
      <img class="doc-logo" src="img/logo.png" alt="Jacks">
      <div class="doc-empresa">
        <div class="doc-nombre">${EMPRESA.nombre}</div>
        <div>${EMPRESA.direccion}</div><div>Telf: ${EMPRESA.telefono}</div><div>R.I.F: ${EMPRESA.rif}</div>
      </div>
    </div>
    <div class="doc-numero">NOTA DE ENTREGA ${numNota(n.numero)}</div>
    <div class="doc-box">
      <div class="doc-fila2"><div>CLIENTE: ${esc(n.cliente)}</div><div class="r">FECHA: ${fmtFecha(n.fecha)}</div></div>
      <div class="doc-fila2"><div>TELÉFONO: ${esc(n.telefono)}</div><div class="r">VEHÍCULO: ${esc(n.vehiculo)}</div></div>
    </div>
    <table class="doc-items">
      <thead><tr><th>CANTIDAD</th><th>DESCRIPCIÓN</th><th>SKU</th><th class="num">PRECIO USD</th><th class="num">TOTAL USD</th></tr></thead>
      <tbody>${its.map((it) => `<tr><td>${fmtCant(it.cant)} ${esc(it.unidad)}</td><td>${esc(it.desc)}</td><td>${esc(it.sku)}</td><td class="num">${fmtUSD(n0(it.pvp))}</td><td class="num">${fmtUSD(lineaPVP(it))}</td></tr>`).join('')}</tbody>
    </table>
    <div class="doc-totales">
      <div>TOTAL DE ITEMS: ${its.length}</div>
      <div class="doc-sumas"><div class="total"><span>TOTAL USD:</span><span>${fmtUSD(t.total)}</span></div></div>
    </div>
    ${n.estado === 'cerrada' ? `<div class="doc-obs"><div class="lbl">Forma de pago</div><div class="obs-texto">${n.pagos.map((p) => `${esc(nombreMetodo(p.metodo))}: ${fmtUSD(p.monto)} USD${esc(detalleBs(p))}`).join('<br>')}</div></div>` : ''}
  </div>`;
}
const pdfNota = (n) => imprimirDocumento(docNotaHTML(n), `Nota de entrega ${numNota(n.numero).slice(1)}${n.cliente ? ' - ' + n.cliente : ''}`);

// ===================== ADMINISTRACIÓN: RESUMEN Y CUENTAS =====================
const NOMBRES_MES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const nombreMes = (m) => { const [y, mm] = m.split('-').map(Number); return `${NOMBRES_MES[mm - 1]} ${y}`; };
function moverMes(m, d) { const [y, mm] = m.split('-').map(Number); const x = new Date(y, mm - 1 + d, 1); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`; }

function pintarAdmin() {
  const cont = $('#tab-admin'); if (!cont) return;
  const deben = cuentasPorCobrar().filter((g) => g.pendiente > 0).length;
  cont.innerHTML = `<div class="subtabs">
      <button class="subtab ${admSub === 'resumen' ? 'active' : ''}" data-adm="resumen">Resumen del mes</button>
      <button class="subtab ${admSub === 'cuentas' ? 'active' : ''}" data-adm="cuentas">Cuentas</button>
      <button class="subtab ${admSub === 'cobrar' ? 'active' : ''}" data-adm="cobrar">Cuentas por cobrar${deben ? ` <span class="badge">${deben}</span>` : ''}</button>
    </div>
    <div id="adm-cuerpo">${admSub === 'resumen' ? resumenHTML() : admSub === 'cobrar' ? cobrarHTML() : admCuenta ? detalleCuentaHTML(admCuenta) : cuentasHTML()}</div>`;
}

// Detalle del total facturado: las notas cerradas del mes que lo forman
function notasDelMes(mes) {
  return (db.notas || []).filter((n) => n.estado === 'cerrada' && (n.fecha || '').startsWith(mes))
    .sort((a, b) => (a.fecha || '').localeCompare(b.fecha || '') || (a.numero || 0) - (b.numero || 0));
}
function detalleFacturado(mes) {
  const notas = notasDelMes(mes);
  const r = resumenMes(mes);
  const pagoTxt = (n) => (n.pagos || []).map((p) => nombreMetodo(p.metodo)).join(' + ') || '—';
  abrirModal(`
    <h3>Total facturado · ${nombreMes(mes)}</h3>
    <p>${notas.length} nota${notas.length === 1 ? '' : 's'} cerrada${notas.length === 1 ? '' : 's'} · <strong>${fmtUSD(r.total)} USD</strong> · ganancia <strong class="pos">${fmtUSD(r.ganancia)} USD</strong></p>
    ${notas.length ? `<div class="table-wrap detalle-facturado"><table>
      <thead><tr><th>Nota</th><th>Fecha</th><th>Cliente</th><th>Vehículo</th><th>Pago</th><th class="num">Total USD</th><th class="num">Ganancia</th></tr></thead>
      <tbody>${notas.map((n) => { const t = totalesNota(n); return `<tr>
        <td><button type="button" class="link" data-fact-nota="${n.id}">${numNota(n.numero)}</button></td>
        <td>${fmtFecha(n.fecha)}</td><td>${esc(n.cliente || '—')}</td><td>${esc(n.vehiculo || '—')}</td><td>${esc(pagoTxt(n))}</td>
        <td class="num"><strong>${fmtUSD(t.total)}</strong></td><td class="num pos">${fmtUSD(t.ganancia)}</td></tr>`; }).join('')}</tbody>
      <tfoot><tr><th colspan="5">Total del mes</th><th class="num">${fmtUSD(r.total)}</th><th class="num">${fmtUSD(r.ganancia)}</th></tr></tfoot>
    </table></div>` : '<p class="vacio">No hay notas cerradas en este mes.</p>'}
    <div class="actions"><button type="button" class="btn primary" data-act="cerrar">Cerrar</button></div>`);
  $('.detalle-facturado')?.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-fact-nota]'); if (!b) return;
    const n = db.notas.find((x) => x.id === b.dataset.factNota); if (!n) return;
    if (notaDirty && !await confirmarSinGuardar()) return;
    cerrarModal();
    notaDirty = false;
    $('.tab[data-tab="notas"]').click();
    notaEdit = clonarNota(n); notaDirty = false; pintarEditorNota(); window.scrollTo(0, 0);
  });
}

// Íconos de las tarjetas (trazos simples, heredan el color)
const ICONOS_ADM = {
  banco: '<path d="M3 10h18M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18M12 3l9 5H3z"/>',
  factura: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3"/>',
  caja: '<path d="M3 7l9-4 9 4-9 4zM3 7v10l9 4 9-4V7M12 11v10"/>',
  sube: '<path d="M3 17l6-6 4 4 8-8M15 7h6v6"/>',
  llave: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18v3h3l6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z"/>',
  persona: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>',
};
const iconoAdm = (k) => `<span class="tj-icono"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONOS_ADM[k]}</svg></span>`;
const montoTj = (x, moneda = 'USD') => `<span class="tj-monto ${x < 0 ? 'neg' : ''}">${x < 0 ? '-' : ''}${moneda === 'Bs' ? `${fmtBs(Math.abs(x))} <small>Bs</small>` : '$' + fmtUSD(Math.abs(x))}</span>`;
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

// Tarjeta al estilo del sistema anterior: ícono + título, monto grande y pie gris con detalle
function tarjetaHTML({ icono, titulo, monto, moneda = 'USD', sub = '', pie = '', pieTitulo = '', clase = '', attrs = '' }) {
  return `<div class="tj ${clase}" ${attrs}>
    <div class="tj-cuerpo">
      <div class="tj-titulo">${iconoAdm(icono)}<span>${esc(titulo)}</span></div>
      ${montoTj(monto, moneda)}
      ${sub ? `<div class="tj-sub">${sub}</div>` : ''}
    </div>
    ${pie ? `<div class="tj-pie">${pieTitulo ? `<span class="tj-pie-t">${esc(pieTitulo)}</span>` : ''}<div class="tj-chips">${pie}</div></div>` : ''}
  </div>`;
}

let admTec = null; // técnico abierto en el resumen (null = ninguno)

function resumenHTML() {
  const r = resumenMes(admMes);
  // Botones: técnicos configurados + cualquiera con M/o este mes (incluye "sin técnico")
  const nombres = [...new Set([...tecnicos(), ...Object.keys(r.tecnicos)])];
  const tecSel = admTec !== null && nombres.includes(admTec) ? admTec : null;
  const chip = (t) => `<span class="tj-chip">${t}</span>`;
  return `<div class="card">
    <div class="form-head">
      <h2>Resumen de ${nombreMes(admMes)}</h2>
      <div class="mes-sel">
        <button class="btn small ghost" data-adm="mes-prev" aria-label="Mes anterior">‹</button>
        <input type="month" id="adm-mes" aria-label="Mes del resumen" value="${admMes}">
        <button class="btn small ghost" data-adm="mes-next" aria-label="Mes siguiente">›</button>
      </div>
    </div>
    <p class="hint">Notas de entrega <strong>cerradas</strong> con fecha de este mes. Los retiros de las cuentas no afectan estas cifras.</p>
    <div class="tecs-botones">
      <span class="tj-pie-t">Pago semanal a técnicos (40 % M/o) · lo que falta por pagar; toca para ver sus semanas:</span>
      ${nombres.map((t) => { const pend = pendienteTecnico(t); return `<button type="button" class="tec-btn ${t === tecSel ? 'activo' : ''}" data-adm="tec" data-tec="${esc(t)}" title="Lo que falta por pagarle (se reinicia al pagar)">${iconoAdm('persona')}<span>${t ? esc(t) : 'Sin técnico'}</span><strong>${pend > 0 ? `$${fmtUSD(pend)}` : '✓ Al día'}</strong></button>`; }).join('')}
    </div>
    ${tecSel !== null ? tecnicoDetalleHTML(tecSel) : ''}
    <div class="tarjetas">
      ${tarjetaHTML({ icono: 'factura', titulo: 'Total facturado', monto: r.total, clase: 'tj-cuenta', attrs: 'data-adm="facturado" role="button" tabindex="0" title="Ver las notas de entrega del mes"', pieTitulo: 'Notas cerradas:', pie: chip(`${r.notas} nota${r.notas === 1 ? '' : 's'} · ver detalle`) })}
      ${tarjetaHTML({ icono: 'caja', titulo: 'Costo', monto: r.costo, pieTitulo: 'Del facturado:', pie: chip(`${pct(r.costo, r.total)} %`) })}
      ${tarjetaHTML({ icono: 'llave', titulo: 'Mano de obra', monto: r.mo, pieTitulo: 'Técnicos (40 %):', pie: chip('$' + fmtUSD(r.comision)) })}
      ${tarjetaHTML({ icono: 'sube', titulo: 'Ganancia total', monto: r.ganancia, clase: 'tj-ok', sub: 'Facturado − costo − 40 % técnicos', pieTitulo: 'Margen:', pie: chip(`${pct(r.ganancia, r.total)} %`) })}
    </div>
  </div>`;
}

// ---------- Pago semanal a los técnicos (semanas de lunes a viernes) ----------
const lunesDe = (iso) => { const d = parseISO(iso); return sumarDias(iso, -((d.getDay() + 6) % 7)); };
const fechaCorta = (iso) => fmtFecha(iso).slice(0, 5);

// La semana de pago cierra el viernes: una nota de sábado o domingo va a la semana siguiente
const lunesPago = (iso) => { const dia = parseISO(iso).getDay(); return dia === 6 ? sumarDias(iso, 2) : dia === 0 ? sumarDias(iso, 1) : lunesDe(iso); };

// Semanas que tocan el mes elegido (o todas si no se indica mes), con las notas cerradas del
// técnico que tienen M/o.
function semanasTecnico(nombre, mes = null) {
  const ini = mes ? mes + '-01' : ''; const fin = mes ? sumarDias(moverMes(mes, 1) + '-01', -1) : '9999-12-31';
  const semanas = new Map();
  (db.notas || []).filter((n) => n.estado === 'cerrada' && (n.tecnico || '') === nombre).forEach((n) => {
    const t = totalesNota(n); if (!t.mo) return;
    const lunes = lunesPago(n.fecha); const viernes = sumarDias(lunes, 4);
    if (viernes < ini || lunes > fin) return;
    const s = semanas.get(lunes) || { lunes, viernes, mo: 0, comision: 0, notas: [] };
    s.mo = r2(s.mo + t.mo); s.comision = r2(s.comision + t.comision);
    s.notas.push({ id: n.id, numero: n.numero, fecha: n.fecha, cliente: n.cliente, vehiculo: n.vehiculo, mo: t.mo, comision: t.comision });
    semanas.set(lunes, s);
  });
  return [...semanas.values()].sort((a, b) => a.lunes.localeCompare(b.lunes)).map((s) => {
    s.notas.sort((a, b) => a.fecha.localeCompare(b.fecha) || a.numero - b.numero);
    s.desde = s.notas[0].fecha < s.lunes ? s.notas[0].fecha : s.lunes; // sábado/domingo previo
    s.hasta = s.viernes;
    return s;
  });
}
// Lo que falta por pagarle al técnico (todas las semanas cerradas, descontando lo ya pagado)
function pendienteTecnico(nombre) {
  return r2(semanasTecnico(nombre).reduce((a, s) => a + Math.max(0, r2(s.comision - pagadoSemanaTec(nombre, s.lunes, s.comision))), 0));
}
const textoRangoSemana = (s) => `${s.desde < s.lunes ? (parseISO(s.desde).getDay() === 6 ? 'Sábado' : 'Domingo') : 'Lunes'} ${fechaCorta(s.desde)} al viernes ${fechaCorta(s.viernes)}`;

let admSemana = null; // semana abierta (fecha del lunes)

function tecnicoDetalleHTML(nombre) {
  const semanas = semanasTecnico(nombre, admMes);
  const total = r2(semanas.reduce((a, s) => a + s.comision, 0));
  return `<div class="tec-detalle">
    <div class="tec-detalle-head">
      <strong>${nombre ? esc(nombre) : 'Sin técnico asignado'} · pagos semanales</strong>
      <span>Semanas de ${nombreMes(admMes)}: <strong class="pos">$${fmtUSD(total)}</strong></span>
    </div>
    ${semanas.length ? `<div class="semanas">${semanas.map((s) => {
      const abierta = admSemana === s.lunes;
      return `<div class="semana ${abierta ? 'abierta' : ''}">
        <button type="button" class="semana-btn" data-adm="semana" data-lunes="${s.lunes}" aria-expanded="${abierta}">
          <span class="semana-rango">${textoRangoSemana(s)}</span>
          <span class="semana-info">${s.notas.length} nota${s.notas.length === 1 ? '' : 's'} · M/o $${fmtUSD(s.mo)}</span>
          <strong class="semana-pago">A pagar $${fmtUSD(s.comision)}</strong>
          <span class="semana-flecha" aria-hidden="true">${abierta ? '▴' : '▾'}</span>
        </button>
        ${semanaPagoHTML(nombre, s)}
        ${abierta ? `<div class="table-wrap"><table>
          <thead><tr><th>Nota</th><th>Fecha</th><th>Cliente</th><th>Vehículo</th><th class="num">M/o</th><th class="num">40 %</th></tr></thead>
          <tbody>${s.notas.map((l) => `<tr><td><button type="button" class="link" data-adm="ver-nota" data-ntid="${l.id}">${numNota(l.numero)}</button></td><td>${fmtFecha(l.fecha)}</td><td>${esc(l.cliente || '—')}</td><td>${esc(l.vehiculo || '—')}</td><td class="num">${fmtUSD(l.mo)}</td><td class="num"><strong>${fmtUSD(l.comision)}</strong></td></tr>`).join('')}</tbody>
          <tfoot><tr><th colspan="4">Total de la semana</th><th class="num">${fmtUSD(s.mo)}</th><th class="num">${fmtUSD(s.comision)}</th></tr></tfoot>
        </table></div>` : ''}
      </div>`;
    }).join('')}</div>` : '<p class="vacio">Sin mano de obra en las semanas de este mes.</p>'}
  </div>`;
}

// ---------- Pagar la semana a un técnico ----------
// Cada pago es un retiro (db.movimientos, tipo "retiro") en la cuenta elegida, marcado con
// pagoTec { tecnico, lunes } y su equivalente en USD. Si se borra el retiro desde la cuenta,
// la semana vuelve a quedar por pagar. No cambia las ganancias: el 40 % ya se descuenta ahí.
// Pagos hechos antes de que se guardara la marca: se reconocen por su motivo
// "Pago semanal a Jose (semana 30/11 al 04/12)" (el año sale de la fecha del retiro).
const RE_MOTIVO_PAGO_TEC = /^Pago semanal a (.+) \(semana (\d{2})\/(\d{2}) al \d{2}\/\d{2}\)$/;
function pagoTecDe(m) {
  if (m.pagoTec) return m.pagoTec;
  const r = RE_MOTIVO_PAGO_TEC.exec(String(m.motivo || '').trim()); if (!r) return null;
  let anio = Number(String(m.fecha || '').slice(0, 4)); if (!anio) return null;
  if (Number(r[3]) === 12 && String(m.fecha).slice(5, 7) === '01') anio -= 1; // semana de fin de año pagada en enero
  return { tecnico: r[1] === 'técnico' ? '' : r[1], lunes: lunesPago(`${anio}-${r[3]}-${r[2]}`) };
}
const pagosSemanaTec = (tecnico, lunes) => (db.movimientos || []).filter((m) => { if (m.tipo !== 'retiro') return false; const p = pagoTecDe(m); return p && p.tecnico === (tecnico || '') && p.lunes === lunes; });
// Monto pagado en USD. Un pago viejo desde una cuenta en Bs que perdió su equivalente en USD
// se toma como pago completo de la semana (comision), para no pedir pagarla otra vez.
function pagadoSemanaTec(tecnico, lunes, comision = 0) {
  const movs = pagosSemanaTec(tecnico, lunes);
  if (comision > 0 && movs.some((m) => !(m.usd > 0) && esMetodoBs(m.cuenta) && !(m.tasa > 0))) return r2(comision);
  return r2(movs.reduce((a, m) => a + (m.usd > 0 ? m.usd : esMetodoBs(m.cuenta) ? (m.tasa > 0 ? n0(m.montoBs) / m.tasa : 0) : n0(m.monto)), 0));
}
function semanaPagoHTML(nombre, s) {
  if (!(s.comision > 0)) return '';
  const pagado = pagadoSemanaTec(nombre, s.lunes, s.comision);
  const falta = r2(s.comision - pagado);
  const movs = pagosSemanaTec(nombre, s.lunes);
  const como = [...new Set(movs.map((m) => nombreMetodo(m.cuenta)))].join(' + ');
  const ult = movs.map((m) => m.fecha).sort().at(-1);
  const puedePagar = !(typeof soloLectura === 'function' && soloLectura());
  return `<div class="semana-pago-acc">
    ${pagado > 0 ? `<span class="semana-pagado">✓ Pagado ${fmtUSD(pagado)} USD${ult ? ` el ${fmtFecha(ult)}` : ''}${como ? ` · ${esc(como)}` : ''}</span>` : ''}
    ${falta > 0.005 && puedePagar ? `<button type="button" class="btn small primary" data-adm="pagar-tec" data-tec="${esc(nombre || '')}" data-lunes="${s.lunes}">Pagar ${fmtUSD(falta)} USD</button>` : ''}
  </div>`;
}
function formPagoTecnico(tecnico, lunes) {
  const s = semanasTecnico(tecnico, admMes).find((x) => x.lunes === lunes); if (!s) return;
  const falta = r2(s.comision - pagadoSemanaTec(tecnico, lunes, s.comision)); if (!(falta > 0.005)) return;
  let tasaDia = tasaGuardada();
  let filas = [{ metodo: ultimoMetodo(), monto: falta }];
  const prepBs = (p) => { if (esMetodoBs(p.metodo)) { p.tasa = Number.isFinite(p.tasa) ? p.tasa : tasaDia; p.montoBs = p.tasa > 0 && Number.isFinite(p.monto) ? r2(p.monto * p.tasa) : NaN; } };
  filas.forEach(prepBs);
  const filaHTML = (p, i) => `<div class="pago-fila ${esMetodoBs(p.metodo) ? 'con-bs' : ''}" data-pi="${i}">
      <select data-pg="metodo" aria-label="Cuenta de la que sale el pago">${METODOS_PAGO.map((m) => `<option value="${m.id}" ${m.id === p.metodo ? 'selected' : ''}>${esc(m.n)}</option>`).join('')}</select>
      <input data-pg="monto" inputmode="decimal" value="${esc(fmtCampo(p.monto))}" aria-label="Monto USD" placeholder="Monto USD">
      <span class="hint">Saldo: ${esc(fmtMontoCuenta(p.metodo, saldoCuenta(p.metodo)))}</span>
      ${filas.length > 1 ? '<button type="button" class="btn tiny ghost" data-pg="quitar" title="Quitar" aria-label="Quitar esta cuenta">✕</button>' : '<span></span>'}
      ${esMetodoBs(p.metodo) ? `<div class="pago-bs">
        <label>Monto en Bs<input data-pg="bs" inputmode="decimal" value="${Number.isFinite(p.montoBs) ? esc(fmtBs(p.montoBs)) : ''}" placeholder="Ej: 46.500,00"></label>
        <label>Tasa (Bs por 1 USD)<input data-pg="tasa" inputmode="decimal" value="${Number.isFinite(p.tasa) ? esc(fmtBs(p.tasa)) : ''}" placeholder="Ej: 929,84"></label>
        <button type="button" class="btn small ghost" data-pg="bcv" title="Traer la tasa oficial del BCV de hoy">Tasa BCV</button>
      </div>` : ''}
    </div>`;
  const rango = `${fechaCorta(s.desde)} al ${fechaCorta(s.viernes)}`;
  abrirModal(`
    <h3>Pagar a ${esc(tecnico || 'técnico sin asignar')}</h3>
    <p>Semana del ${esc(rango)} · A pagar: <strong>${fmtUSD(falta)} USD</strong> (40 % de M/o)</p>
    <p class="hint">Elige de qué cuenta(s) sale el pago. Se registra como retiro en cada cuenta; no cambia las ganancias.</p>
    <div id="ptec-lista"></div>
    <button type="button" class="btn small ghost" id="ptec-anadir">+ Pagar desde otra cuenta</button>
    <div class="grid u-mt12"><label>Fecha del pago<input id="ptec-fecha" type="date" value="${hoyISO()}" required></label></div>
    <p id="ptec-estado" class="pagos-estado"></p>
    <div class="actions"><button type="button" class="btn ghost" data-act="cerrar">Cancelar</button><button type="button" class="btn primary" id="ptec-confirmar">Registrar pago</button></div>`);
  const lista = $('#ptec-lista');
  const leer = () => {
    filas = $$('#ptec-lista .pago-fila').map((f, i) => {
      const p = { metodo: f.querySelector('[data-pg="metodo"]').value, monto: parseDec(f.querySelector('[data-pg="monto"]').value), bsManual: filas[i]?.bsManual };
      if (esMetodoBs(p.metodo)) {
        const bs = f.querySelector('[data-pg="bs"]'), ta = f.querySelector('[data-pg="tasa"]');
        p.montoBs = bs ? parseBs(bs.value) : filas[i]?.montoBs;
        p.tasa = ta ? parseBs(ta.value) : (filas[i]?.tasa ?? tasaDia);
      }
      return p;
    });
  };
  const suma = () => r2(filas.reduce((a, p) => a + n0(p.monto), 0));
  const estado = () => {
    const resta = r2(falta - suma()); const el = $('#ptec-estado');
    if (Math.abs(resta) < 0.005) { el.className = 'pagos-estado ok'; el.textContent = `✓ Pago completo de la semana: ${fmtUSD(falta)} USD`; return; }
    if (resta < 0) { el.className = 'pagos-estado mal'; el.textContent = `Sobran ${fmtUSD(-resta)} USD: el pago supera lo que se le debe`; return; }
    el.className = 'pagos-estado'; el.textContent = `Pago parcial: quedarán ${fmtUSD(resta)} USD por pagar`;
  };
  const recalcularBs = (fila, campo) => {
    const p = filas[Number(fila.dataset.pi)]; if (!p || !esMetodoBs(p.metodo)) return;
    if (campo === 'bs') p.bsManual = true;
    if (campo === 'monto') p.bsManual = false;
    if (campo === 'tasa' && p.tasa > 0) { tasaDia = p.tasa; guardarTasa(p.tasa); }
    if (!(p.tasa > 0)) return;
    if ((campo === 'bs' || (campo === 'tasa' && p.bsManual)) && Number.isFinite(p.montoBs)) { p.monto = r2(p.montoBs / p.tasa); fila.querySelector('[data-pg="monto"]').value = fmtCampo(p.monto); }
    else if (Number.isFinite(p.monto)) { p.montoBs = r2(p.monto * p.tasa); fila.querySelector('[data-pg="bs"]').value = fmtBs(p.montoBs); }
  };
  const traerBCV = async (fila) => {
    const b = fila?.querySelector('[data-pg="bcv"]'); if (b) { b.disabled = true; b.textContent = 'Buscando…'; }
    const t = await tasaBCV();
    if (b) { b.disabled = false; b.textContent = 'Tasa BCV'; }
    if (!t) { toast('No se pudo obtener la tasa BCV. Escríbela a mano.'); return; }
    const actual = $$('#ptec-lista .pago-fila')[Number(fila.dataset.pi)]; if (!actual?.querySelector('[data-pg="tasa"]')) return;
    actual.querySelector('[data-pg="tasa"]').value = fmtBs(t);
    leer(); recalcularBs(actual, 'tasa'); estado();
  };
  const pintar = () => {
    lista.innerHTML = filas.map(filaHTML).join('');
    estado();
    const i = filas.findIndex((p) => esMetodoBs(p.metodo) && !(p.tasa > 0));
    if (i >= 0) traerBCV($$('#ptec-lista .pago-fila')[i]);
  };
  lista.addEventListener('input', (e) => {
    const campo = e.target.dataset.pg; if (!['monto', 'bs', 'tasa'].includes(campo)) return;
    leer(); recalcularBs(e.target.closest('.pago-fila'), campo); estado();
  });
  lista.addEventListener('change', (e) => {
    if (e.target.dataset.pg !== 'metodo') return;
    leer(); prepBs(filas[Number(e.target.closest('.pago-fila').dataset.pi)]); pintar();
  });
  lista.addEventListener('click', (e) => {
    if (e.target.closest('[data-pg="bcv"]')) { traerBCV(e.target.closest('.pago-fila')); return; }
    if (!e.target.closest('[data-pg="quitar"]')) return;
    leer(); filas.splice(Number(e.target.closest('.pago-fila').dataset.pi), 1); pintar();
  });
  $('#ptec-anadir').onclick = () => {
    leer();
    const usados = new Set(filas.map((p) => p.metodo));
    const nuevo = { metodo: (METODOS_PAGO.find((m) => !usados.has(m.id)) || METODOS_PAGO[0]).id, monto: Math.max(0, r2(falta - suma())) };
    prepBs(nuevo); filas.push(nuevo); pintar();
  };
  pintar();
  setTimeout(() => $('#ptec-lista [data-pg="monto"]')?.select(), 30);
  $('#ptec-confirmar').onclick = async () => {
    leer();
    const validas = filas.filter((p) => n0(p.monto) > 0);
    if (!validas.length) { await avisar('Escribe el monto pagado en al menos una cuenta.'); return; }
    if (filas.some((p) => !Number.isFinite(p.monto) || p.monto < 0)) { await avisar('Revisa los montos: deben ser números mayores que 0 (quita las cuentas que no uses).'); return; }
    const malBs = validas.find((p) => esMetodoBs(p.metodo) && (!(p.tasa > 0) || !(p.montoBs > 0)));
    if (malBs) { await avisar(`Para pagar desde ${nombreMetodo(malBs.metodo)} escribe el monto en Bs y la tasa, o pulsa «Tasa BCV».`); return; }
    const s2 = r2(validas.reduce((a, p) => a + p.monto, 0));
    if (s2 > falta + TOLERANCIA_ABONO) { await avisar(`El pago (${fmtUSD(s2)} USD) supera lo que se le debe esta semana (${fmtUSD(falta)} USD).`); return; }
    for (const p of validas) {
      const saldo = saldoCuenta(p.metodo); const sale = esMetodoBs(p.metodo) ? p.montoBs : p.monto;
      if (sale > saldo + 0.001) { await avisar(`La cuenta ${nombreMetodo(p.metodo)} no tiene saldo suficiente (${fmtMontoCuenta(p.metodo, saldo)}).`); return; }
    }
    const fecha = $('#ptec-fecha').value || hoyISO(); const ahora = new Date().toISOString();
    validas.forEach((p) => {
      const enBs = esMetodoBs(p.metodo);
      const mov = { id: uid(), tipo: 'retiro', cuenta: p.metodo, monto: enBs ? 0 : r2(p.monto), usd: r2(p.monto), fecha, motivo: `Pago semanal a ${tecnico || 'técnico'} (semana ${rango})`, pagoTec: { tecnico: tecnico || '', lunes }, creado: ahora, por: quienSoy() };
      if (enBs) { mov.montoBs = r2(p.montoBs); mov.tasa = Math.round(p.tasa * 10000) / 10000; }
      db.movimientos.push(mov);
    });
    try { localStorage.setItem(METODO_KEY, validas[0].metodo); } catch { /* sin almacenamiento */ }
    cerrarModal();
    await guardar();
    pintarAdmin();
    toast(`Pago a ${tecnico || 'técnico'} registrado: ${validas.map((p) => `${nombreMetodo(p.metodo)} ${fmtUSD(p.monto)}`).join(' + ')}`);
  };
}

function tarjetasCuentasHTML(r = resumenMes(hoyISO().slice(0, 7))) {
  return `<div class="tarjetas">${METODOS_PAGO.map((m) => {
    const enBs = esMetodoBs(m.id); const pend = pendientesBs(m.id);
    return tarjetaHTML({
      icono: 'banco', titulo: m.n, monto: saldoCuenta(m.id), moneda: monedaCuenta(m.id), clase: 'tj-cuenta', attrs: `data-cuenta="${m.id}" role="button" tabindex="0"`,
      sub: `Total disponible${pend ? ` · <span class="aviso-bs">${pend} movimiento(s) sin monto en Bs</span>` : ''}`,
      pieTitulo: `Cobrado en ${nombreMes(admMes).split(' ')[0].toLowerCase()}:`,
      pie: `<span class="tj-chip">${enBs ? `${fmtBs(r.metodosBs?.[m.id] || 0)} Bs` : `$${fmtUSD(r.metodos[m.id] || 0)}`}</span><button type="button" class="tj-chip tj-accion" data-adm="depositar" data-cuenta="${m.id}">+ Añadir</button><button type="button" class="tj-chip tj-accion" data-adm="retirar" data-cuenta="${m.id}">Retirar</button>`,
    });
  }).join('')}</div>`;
}

function cuentasHTML() {
  return `<div class="card">
    <h2>Cuentas</h2>
    <p class="hint">Cada método de pago es una cuenta. El total disponible suma los pagos de las notas, los cobros de crédito y el saldo añadido a mano, y resta los retiros. Toca una cuenta para ver sus movimientos.</p>
    ${tarjetasCuentasHTML(resumenMes(admMes))}
  </div>`;
}

function detalleCuentaHTML(cuenta) {
  const movs = movimientosCuenta(cuenta);
  const s = movs.at(-1)?.saldo || 0;
  const enBs = esMetodoBs(cuenta);
  const f = (x) => (enBs ? fmtBs(x) : fmtUSD(x));
  const pend = movs.filter((m) => m.sinBs).length;
  return `<div class="card">
    <div class="form-head">
      <div><h2>${esc(nombreMetodo(cuenta))}</h2><p class="hint u-m0">Saldo actual: <strong class="${s < 0 ? 'neg' : ''}">${fmtMontoCuenta(cuenta, s)}</strong></p></div>
      <div class="nota-nuevas">
        <button type="button" class="btn primary" data-adm="depositar" data-cuenta="${cuenta}">+ Añadir saldo</button>
        <button type="button" class="btn ghost" data-adm="retirar" data-cuenta="${cuenta}">Retirar saldo</button>
        <button type="button" class="btn small ghost" data-adm="cuentas">← Todas las cuentas</button>
      </div>
    </div>
    ${pend ? `<div class="aviso-cambios" role="status"><strong>${pend} movimiento(s) sin monto en Bs.</strong> Se registraron solo en USD antes de que la app guardara los bolívares, así que no suman al saldo. Pulsa «Completar Bs» en cada uno.</div>` : ''}
    <div class="table-wrap"><table>
      <thead><tr><th>Fecha</th><th>Movimiento</th><th class="num">Ingreso ${monedaCuenta(cuenta)}</th><th class="num">Retiro ${monedaCuenta(cuenta)}</th><th class="num">Saldo ${monedaCuenta(cuenta)}</th><th></th></tr></thead>
      <tbody>${movs.map((m, i) => ({ m, i })).reverse().map(({ m, i }) => `<tr>
        <td>${fmtFecha(m.fecha)}</td>
        <td>${m.deposito ? `Saldo añadido: ${esc(m.texto)}${m.por ? `<br><small class="hint">${esc(m.por)}</small>` : ''}` : m.tipo === 'ingreso' ? `<button type="button" class="link" data-adm="ver-nota" data-ntid="${m.notaId}">${esc(m.texto)}</button>${enBs && !m.sinBs ? `<br><small class="hint">${fmtUSD(m.usd)} USD a ${fmtBs(m.tasa)}</small>` : ''}${m.vehiculo ? `<br><small class="hint"><svg class="ico" width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 17h14v-5l-2-5H7l-2 5Z"/><circle cx="8" cy="17" r="2"/><circle cx="16" cy="17" r="2"/></svg> ${esc(m.vehiculo)}</small>` : ''}${m.ref ? `<br><small class="hint">Ref. ${esc(m.ref)}</small>` : ''}` : `Retiro: ${esc(m.texto)}${m.por ? `<br><small class="hint">${esc(m.por)}</small>` : ''}`}</td>
        ${m.sinBs
          ? `<td class="num" colspan="2"><span class="aviso-bs">${fmtUSD(Math.abs(m.usd))} USD · sin monto en Bs</span><br><button type="button" class="btn tiny ghost" data-adm="completar-bs" data-mi="${i}">Completar Bs</button></td>`
          : `<td class="num pos">${m.monto > 0 ? f(m.monto) : ''}</td>
        <td class="num neg">${m.monto < 0 ? f(-m.monto) : ''}</td>`}
        <td class="num"><strong>${f(m.saldo)}</strong></td>
        <td>${m.tipo === 'retiro' || m.deposito ? `<button type="button" class="btn tiny ghost" data-adm="borrar-retiro" data-mid="${m.id}" title="Eliminar movimiento" aria-label="Eliminar movimiento">✕</button>` : ''}</td>
      </tr>`).join('')}</tbody>
    </table></div>
    ${movs.length ? '' : '<p class="vacio">Esta cuenta todavía no tiene movimientos.</p>'}
  </div>`;
}

function formRetiro(cuenta) {
  const saldo = saldoCuenta(cuenta);
  const enBs = esMetodoBs(cuenta);
  abrirModal(`
    <h3>Retirar saldo · ${esc(nombreMetodo(cuenta))}</h3>
    <p>Saldo disponible: <strong>${fmtMontoCuenta(cuenta, saldo)}</strong></p>
    <p class="hint">El retiro baja el saldo de esta cuenta. No cambia las ganancias del resumen.</p>
    <form id="form-retiro">
      <div class="grid">
        <label>Monto ${enBs ? 'Bs' : 'USD'} *<input name="monto" inputmode="decimal" required placeholder="${enBs ? 'Ej: 50.000,00' : '0.00'}"></label>
        <label>Fecha<input name="fecha" type="date" value="${hoyISO()}" required></label>
      </div>
      <div class="retiro-resumen" aria-live="polite">
        <div class="retiro-fila"><span>Saldo actual</span><span>${fmtMontoCuenta(cuenta, saldo)}</span></div>
        <div class="retiro-fila"><span>Monto a retirar</span><span id="retiro-menos" class="neg">—</span></div>
        <div class="retiro-final" id="retiro-final"><span>Saldo final</span><strong id="retiro-queda">${fmtMontoCuenta(cuenta, saldo)}</strong></div>
      </div>
      <label class="full">Motivo<input name="motivo" placeholder="Ej: pago a proveedor, retiro personal…"></label>
      <p id="retiro-msg" class="hint u-error"></p>
      <div class="actions"><button type="button" class="btn ghost" data-act="cerrar">Cancelar</button><button class="btn primary">Registrar retiro</button></div>
    </form>`);
  setTimeout(() => $('#form-retiro [name="monto"]').focus(), 30);
  // Al escribir el monto se ve al momento cuánto queda en la cuenta
  $('#form-retiro [name="monto"]').oninput = (e) => {
    const m = r2(enBs ? parseBs(e.target.value) : parseDec(e.target.value));
    const ok = Number.isFinite(m) && m > 0;
    const queda = r2(saldo - (ok ? m : 0));
    $('#retiro-menos').textContent = ok ? `− ${fmtMontoCuenta(cuenta, m)}` : '—';
    $('#retiro-queda').textContent = fmtMontoCuenta(cuenta, queda);
    $('#retiro-final').classList.toggle('negativo', queda < -0.001);
    $('#retiro-msg').textContent = queda < -0.001 ? `El monto supera el saldo disponible (${fmtMontoCuenta(cuenta, saldo)}).` : '';
  };
  $('#form-retiro').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target; const monto = r2(enBs ? parseBs(f.monto.value) : parseDec(f.monto.value));
    if (!(monto > 0)) { $('#retiro-msg').textContent = 'Escribe un monto mayor que 0.'; return; }
    if (monto > saldo + 0.001) { $('#retiro-msg').textContent = `El monto supera el saldo disponible (${fmtMontoCuenta(cuenta, saldo)}).`; return; }
    // En cuentas en Bs el retiro se guarda en Bs (montoBs); "monto" (USD) queda en 0
    const mov = { id: uid(), tipo: 'retiro', cuenta, monto: enBs ? 0 : monto, fecha: f.fecha.value || hoyISO(), motivo: f.motivo.value.trim(), creado: new Date().toISOString(), por: quienSoy() };
    if (enBs) mov.montoBs = monto;
    db.movimientos.push(mov);
    cerrarModal();
    await guardar();
    toast(`Retiro de ${fmtMontoCuenta(cuenta, monto)} registrado en ${nombreMetodo(cuenta)}`);
  };
}

// Añadir saldo a una cuenta a mano (saldo inicial, dinero que entró por fuera de una nota, ajuste).
// Sube el saldo de la cuenta pero NO cuenta como venta ni cambia las ganancias del resumen.
function formDeposito(cuenta) {
  const enBs = esMetodoBs(cuenta);
  abrirModal(`
    <h3>Añadir saldo · ${esc(nombreMetodo(cuenta))}</h3>
    <p>Saldo actual: <strong>${fmtMontoCuenta(cuenta, saldoCuenta(cuenta))}</strong></p>
    <p class="hint">Para el saldo inicial de la cuenta o dinero que entró sin una nota de entrega. No cuenta como venta ni cambia las ganancias.</p>
    <form id="form-deposito">
      <div class="grid">
        <label>Monto ${enBs ? 'Bs' : 'USD'} *<input name="monto" inputmode="decimal" required placeholder="${enBs ? 'Ej: 50.000,00' : '0.00'}"></label>
        <label>Fecha<input name="fecha" type="date" value="${hoyISO()}" required></label>
      </div>
      <label class="full">Motivo<input name="motivo" placeholder="Ej: saldo inicial, depósito, ajuste…"></label>
      <p id="deposito-msg" class="hint u-error"></p>
      <div class="actions"><button type="button" class="btn ghost" data-act="cerrar">Cancelar</button><button class="btn primary">Añadir saldo</button></div>
    </form>`);
  setTimeout(() => $('#form-deposito [name="monto"]').focus(), 30);
  $('#form-deposito').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target; const monto = r2(enBs ? parseBs(f.monto.value) : parseDec(f.monto.value));
    if (!(monto > 0)) { $('#deposito-msg').textContent = 'Escribe un monto mayor que 0.'; return; }
    const mov = { id: uid(), tipo: 'deposito', cuenta, monto: enBs ? 0 : monto, fecha: f.fecha.value || hoyISO(), motivo: f.motivo.value.trim(), creado: new Date().toISOString(), por: quienSoy() };
    if (enBs) mov.montoBs = monto;
    db.movimientos.push(mov);
    cerrarModal();
    await guardar();
    toast(`Saldo de ${fmtMontoCuenta(cuenta, monto)} añadido a ${nombreMetodo(cuenta)}`);
  };
}

// ===================== CUENTAS POR COBRAR =====================
// Lo cerrado con el método "Crédito" queda pendiente por cliente. Cada abono se guarda en la
// nota (n.abonos) con el método con que se recibió y entra a esa cuenta; el facturado y la
// ganancia del resumen no cambian (ya contaron al cerrar la nota).
const totalAbonos = (n) => r2((n.abonos || []).reduce((a, x) => a + n0(x.monto), 0));
const creditoNota = (n) => (n.estado === 'cerrada' ? r2((n.pagos || []).filter((p) => esCredito(p.metodo)).reduce((a, p) => a + n0(p.monto), 0)) : 0);
const pendienteNota = (n) => Math.max(0, r2(creditoNota(n) - totalAbonos(n)));
const TOLERANCIA_ABONO = 0.05; // céntimos de redondeo al convertir un abono en Bs

function cuentasPorCobrar() {
  const grupos = new Map();
  (db.notas || []).forEach((n) => {
    const credito = creditoNota(n); if (!(credito > 0)) return;
    const k = norm(n.cliente || '').trim() || '—';
    const g = grupos.get(k) || { clave: k, nombre: (n.cliente || '').trim() || 'Sin nombre', telefono: '', notas: [], credito: 0, abonado: 0, pendiente: 0 };
    const abonado = totalAbonos(n);
    g.notas.push({ n, credito, abonado, pendiente: Math.max(0, r2(credito - abonado)) });
    g.credito = r2(g.credito + credito); g.abonado = r2(g.abonado + abonado); g.pendiente = r2(g.pendiente + Math.max(0, credito - abonado));
    if (!g.telefono && n.telefono) g.telefono = n.telefono;
    grupos.set(k, g);
  });
  return [...grupos.values()].map((g) => { g.notas.sort((a, b) => (a.n.fecha || '').localeCompare(b.n.fecha || '') || (a.n.numero || 0) - (b.n.numero || 0)); return g; })
    .sort((a, b) => b.pendiente - a.pendiente || a.nombre.localeCompare(b.nombre));
}

let cxcFiltro = { q: '', pagadas: false };

// Badge en la pestaña Administración: clientes que deben
function actualizarBadgeCobrar() {
  const n = cuentasPorCobrar().filter((g) => g.pendiente > 0).length;
  const badge = $("#badge-cobrar"); if (badge) { badge.textContent = n; badge.hidden = !n; }
}
// Cuentas por cobrar vive como subpestaña de Administración
function pintarCobrar() {
  actualizarBadgeCobrar();
  if (admSub === "cobrar") pintarAdmin();
}
function cobrarHTML() {
  const todos = cuentasPorCobrar();
  const conDeuda = todos.filter((g) => g.pendiente > 0);

  const totalPend = r2(conDeuda.reduce((a, g) => a + g.pendiente, 0));
  const q = norm(cxcFiltro.q).trim();
  const lista = todos
    .filter((g) => cxcFiltro.pagadas || g.pendiente > 0)
    .filter((g) => !q || norm([g.nombre, g.telefono, ...g.notas.map((x) => `${numNota(x.n.numero)} ${x.n.numero} ${x.n.vehiculo}`)].join(' ')).includes(q));
  const abonoHTML = (n, a) => `<li>
      <span>${fmtFecha(a.fecha)} · ${esc(nombreMetodo(a.metodo))}${a.ref ? ` · Ref. ${esc(a.ref)}` : ''}${a.por ? ` · ${esc(a.por)}` : ''}</span>
      <strong>${fmtUSD(a.monto)} USD${esc(detalleBs(a))}</strong>
      <button type="button" class="btn tiny ghost" data-cxc="borrar-abono" data-ntid="${n.id}" data-abid="${a.id}" title="Eliminar abono" aria-label="Eliminar abono del ${fmtFecha(a.fecha)}">✕</button>
    </li>`;
  const notaHTML = ({ n, credito, abonado, pendiente }) => `<div class="cxc-nota ${pendiente > 0 ? '' : 'pagada'}">
      <div class="cxc-nota-fila">
        <div class="cxc-nota-info">
          <button type="button" class="link" data-cxc="ver-nota" data-ntid="${n.id}">Nota ${numNota(n.numero)}</button>
          <small class="hint">${fmtFecha(n.fechaCierre || n.fecha)}${n.vehiculo ? ' · ' + esc(n.vehiculo) : ''}</small>
        </div>
        <dl class="cxc-cifras">
          <div><dt>Crédito</dt><dd>${fmtUSD(credito)}</dd></div>
          <div><dt>Abonado</dt><dd class="pos">${fmtUSD(abonado)}</dd></div>
          <div><dt>Pendiente</dt><dd><strong class="${pendiente > 0 ? 'neg' : ''}">${pendiente > 0 ? fmtUSD(pendiente) : 'Pagada'}</strong></dd></div>
        </dl>
        ${pendiente > 0 ? `<button type="button" class="btn small primary" data-cxc="cobrar" data-ntid="${n.id}">Cobrar</button>` : '<span></span>'}
      </div>
      ${(n.abonos || []).length ? `<ul class="cxc-abonos">${n.abonos.slice().sort((a, b) => a.fecha.localeCompare(b.fecha)).map((a) => abonoHTML(n, a)).join('')}</ul>` : ''}
    </div>`;
  return `<div class="card">
    <div class="form-head">
      <div>
        <h2>Cuentas por cobrar</h2>
        <p class="hint u-m0">Notas cerradas con el método «Crédito». Pulsa «Cobrar» para registrar el pago con uno o varios métodos; si es parcial queda como abono. Cada pago entra a la cuenta con que se recibió.</p>
      </div>
    </div>
    <div class="tarjetas">
      ${tarjetaHTML({ icono: 'factura', titulo: 'Total por cobrar', monto: totalPend, clase: totalPend > 0 ? '' : 'tj-ok', pieTitulo: 'Clientes que deben:', pie: `<span class="tj-chip">${conDeuda.length}</span>` })}
    </div>
    <div class="filtros">
      <input id="cxc-buscar" type="search" aria-label="Buscar en cuentas por cobrar" placeholder="Buscar por cliente, teléfono, número de nota o vehículo…" value="${esc(cxcFiltro.q)}">
      <label class="cxc-check"><input type="checkbox" id="cxc-pagadas" ${cxcFiltro.pagadas ? 'checked' : ''}> Mostrar las ya pagadas</label>
    </div>
    ${lista.length ? `<div class="cxc-lista">${lista.map((g) => `<section class="cxc-cliente ${g.pendiente > 0 ? '' : 'pagada'}">
        <header class="cxc-cliente-head">
          <div><h3>${esc(g.nombre)}</h3>${g.telefono ? `<small class="hint">${esc(g.telefono)}</small>` : ''}</div>
          <div class="cxc-total"><span>${g.pendiente > 0 ? 'Debe' : 'Pagado'}</span><strong class="${g.pendiente > 0 ? 'neg' : 'pos'}">${fmtUSD(g.pendiente > 0 ? g.pendiente : g.credito)} USD</strong></div>
        </header>
        ${g.notas.filter((x) => cxcFiltro.pagadas || x.pendiente > 0).map(notaHTML).join('')}
      </section>`).join('')}</div>`
    : `<p class="vacio">${todos.length ? 'Ninguna cuenta coincide con la búsqueda.' : 'No hay cuentas por cobrar. Al cerrar una nota elige «Crédito» como método de pago para lo que el cliente queda debiendo.'}</p>`}
  </div>`;
}

// Cobrar una cuenta por cobrar con uno o varios métodos de pago. Si lo cobrado no llega al
// pendiente, queda registrado como abono y la cuenta sigue abierta por el resto.
function formCobro(nota) {
  const pend = pendienteNota(nota); if (!(pend > 0)) return;
  let tasaDia = tasaGuardada();
  let filas = [{ metodo: ultimoMetodo(), monto: pend, ref: '' }];
  const prepBs = (p) => { if (esMetodoBs(p.metodo)) { p.tasa = Number.isFinite(p.tasa) ? p.tasa : tasaDia; p.montoBs = p.tasa > 0 && Number.isFinite(p.monto) ? r2(p.monto * p.tasa) : NaN; } };
  filas.forEach(prepBs);
  const filaHTML = (p, i) => `<div class="pago-fila ${esMetodoBs(p.metodo) ? 'con-bs' : ''}" data-pi="${i}">
      <select data-pg="metodo" aria-label="Método de pago">${METODOS_PAGO.map((m) => `<option value="${m.id}" ${m.id === p.metodo ? 'selected' : ''}>${esc(m.n)}</option>`).join('')}</select>
      <input data-pg="monto" inputmode="decimal" value="${esc(fmtCampo(p.monto))}" aria-label="Monto USD" placeholder="Monto USD">
      <input data-pg="ref" value="${esc(p.ref || '')}" placeholder="Referencia (opcional)" aria-label="Referencia">
      ${filas.length > 1 ? '<button type="button" class="btn tiny ghost" data-pg="quitar" title="Quitar" aria-label="Quitar este método">✕</button>' : '<span></span>'}
      ${esMetodoBs(p.metodo) ? `<div class="pago-bs">
        <label>Monto en Bs<input data-pg="bs" inputmode="decimal" value="${Number.isFinite(p.montoBs) ? esc(fmtBs(p.montoBs)) : ''}" placeholder="Ej: 46.500,00"></label>
        <label>Tasa (Bs por 1 USD)<input data-pg="tasa" inputmode="decimal" value="${Number.isFinite(p.tasa) ? esc(fmtBs(p.tasa)) : ''}" placeholder="Ej: 929,84"></label>
        <button type="button" class="btn small ghost" data-pg="bcv" title="Traer la tasa oficial del BCV de hoy">Tasa BCV</button>
      </div>` : ''}
    </div>`;
  abrirModal(`
    <h3>Cobrar · Nota ${numNota(nota.numero)}</h3>
    <p>${esc(nota.cliente || '')} · Pendiente: <strong>${fmtUSD(pend)} USD</strong></p>
    <p class="hint">Añade uno o varios métodos de pago. Si cobras menos del pendiente se registra como abono y el resto sigue en Cuentas por cobrar.</p>
    <div id="cobro-lista"></div>
    <button type="button" class="btn small ghost" id="cobro-anadir">+ Añadir método de pago</button>
    <div class="grid u-mt12">
      <label>Fecha del cobro<input id="cobro-fecha" type="date" value="${hoyISO()}" required></label>
    </div>
    <p id="cobro-estado" class="pagos-estado"></p>
    <div class="actions"><button type="button" class="btn ghost" data-act="cerrar">Cancelar</button><button type="button" class="btn primary" id="cobro-confirmar">Registrar cobro</button></div>`);
  const lista = $('#cobro-lista');
  const leer = () => {
    filas = $$('#cobro-lista .pago-fila').map((f, i) => {
      const p = { metodo: f.querySelector('[data-pg="metodo"]').value, monto: parseDec(f.querySelector('[data-pg="monto"]').value), ref: f.querySelector('[data-pg="ref"]').value.trim(), bsManual: filas[i]?.bsManual };
      if (esMetodoBs(p.metodo)) {
        const bs = f.querySelector('[data-pg="bs"]'), ta = f.querySelector('[data-pg="tasa"]');
        p.montoBs = bs ? parseBs(bs.value) : filas[i]?.montoBs;
        p.tasa = ta ? parseBs(ta.value) : (filas[i]?.tasa ?? tasaDia);
      }
      return p;
    });
  };
  const suma = () => r2(filas.reduce((a, p) => a + n0(p.monto), 0));
  const hayBs = () => filas.some((p) => esMetodoBs(p.metodo) && Number.isFinite(p.montoBs));
  const estado = () => {
    const s = suma(); const resta = r2(pend - s); const el = $('#cobro-estado'); const btn = $('#cobro-confirmar');
    const redondeo = resta < 0 && -resta <= TOLERANCIA_ABONO && hayBs();
    if (resta < -0.005 && !redondeo) { el.className = 'pagos-estado mal'; el.textContent = `Sobran ${fmtUSD(-resta)} USD: el cobro supera lo pendiente`; btn.textContent = 'Registrar cobro'; return; }
    if (Math.abs(resta) < 0.005 || redondeo) { el.className = 'pagos-estado ok'; el.textContent = `✓ Cobro completo: ${fmtUSD(Math.min(s, pend))} USD. La cuenta queda saldada.`; btn.textContent = 'Cobrar y saldar'; return; }
    el.className = 'pagos-estado'; el.textContent = s > 0 ? `Abono de ${fmtUSD(s)} USD · quedarán ${fmtUSD(resta)} USD pendientes` : `Escribe cuánto cobras (pendiente ${fmtUSD(pend)} USD)`;
    btn.textContent = 'Registrar abono';
  };
  const recalcularBs = (fila, campo) => {
    const i = Number(fila.dataset.pi); const p = filas[i]; if (!p || !esMetodoBs(p.metodo)) return;
    const usd = fila.querySelector('[data-pg="monto"]'), bs = fila.querySelector('[data-pg="bs"]');
    if (campo === 'bs') p.bsManual = true;
    if (campo === 'monto') p.bsManual = false;
    if (campo === 'tasa' && p.tasa > 0) { tasaDia = p.tasa; guardarTasa(p.tasa); }
    if (!(p.tasa > 0)) return;
    const desdeBs = campo === 'bs' || (campo === 'tasa' && p.bsManual);
    if (desdeBs && Number.isFinite(p.montoBs)) { p.monto = r2(p.montoBs / p.tasa); usd.value = fmtCampo(p.monto); }
    else if (Number.isFinite(p.monto)) { p.montoBs = r2(p.monto * p.tasa); bs.value = fmtBs(p.montoBs); }
  };
  const traerBCV = async (fila) => {
    const b = fila?.querySelector('[data-pg="bcv"]'); if (b) { b.disabled = true; b.textContent = 'Buscando…'; }
    const t = await tasaBCV();
    if (b) { b.disabled = false; b.textContent = 'Tasa BCV'; }
    if (!t) { toast('No se pudo obtener la tasa BCV. Escríbela a mano.'); fila?.querySelector('[data-pg="tasa"]')?.focus(); return; }
    const actual = $$('#cobro-lista .pago-fila')[Number(fila.dataset.pi)]; if (!actual?.querySelector('[data-pg="tasa"]')) return; // la fila ya no es en Bs o se cerró la ventana
    actual.querySelector('[data-pg="tasa"]').value = fmtBs(t);
    leer(); recalcularBs(actual, 'tasa'); estado();
  };
  const pintar = () => {
    lista.innerHTML = filas.map(filaHTML).join('');
    estado();
    const i = filas.findIndex((p) => esMetodoBs(p.metodo) && !(p.tasa > 0));
    if (i >= 0) traerBCV($$('#cobro-lista .pago-fila')[i]);
  };
  lista.addEventListener('input', (e) => {
    const campo = e.target.dataset.pg; if (!['monto', 'bs', 'tasa', 'ref'].includes(campo)) return;
    leer(); if (campo !== 'ref') recalcularBs(e.target.closest('.pago-fila'), campo); estado();
  });
  lista.addEventListener('change', (e) => {
    if (e.target.dataset.pg !== 'metodo') return;
    leer(); prepBs(filas[Number(e.target.closest('.pago-fila').dataset.pi)]); pintar();
  });
  lista.addEventListener('click', (e) => {
    if (e.target.closest('[data-pg="bcv"]')) { traerBCV(e.target.closest('.pago-fila')); return; }
    if (!e.target.closest('[data-pg="quitar"]')) return;
    leer(); filas.splice(Number(e.target.closest('.pago-fila').dataset.pi), 1); pintar();
  });
  $('#cobro-anadir').onclick = () => {
    leer();
    const usados = new Set(filas.map((p) => p.metodo));
    const nuevo = { metodo: (METODOS_PAGO.find((m) => !usados.has(m.id)) || METODOS_PAGO[0]).id, monto: Math.max(0, r2(pend - suma())), ref: '' };
    prepBs(nuevo); filas.push(nuevo); pintar();
    $$('#cobro-lista [data-pg="monto"]').at(-1)?.select();
  };
  pintar();
  setTimeout(() => $('#cobro-lista [data-pg="monto"]')?.select(), 30);
  $('#cobro-confirmar').onclick = async () => {
    leer();
    const validas = filas.filter((p) => n0(p.monto) > 0);
    if (!validas.length) { await avisar('Escribe el monto cobrado en al menos un método de pago.'); return; }
    if (filas.some((p) => !Number.isFinite(p.monto) || p.monto < 0)) { await avisar('Revisa los montos: deben ser números mayores que 0 (quita las líneas que no uses).'); return; }
    const malBs = validas.find((p) => esMetodoBs(p.metodo) && (!(p.tasa > 0) || !(p.montoBs > 0)));
    if (malBs) { await avisar(`Para el pago en ${nombreMetodo(malBs.metodo)} escribe el monto en Bs y la tasa, o pulsa «Tasa BCV».`); return; }
    let s = r2(validas.reduce((a, p) => a + p.monto, 0));
    // Céntimos de más por el redondeo de la tasa: se ajustan en el pago en Bs
    if (s > pend && s - pend <= TOLERANCIA_ABONO && hayBs()) { const pb = validas.find((p) => esMetodoBs(p.metodo)); pb.monto = r2(pb.monto - (s - pend)); s = pend; }
    if (s > pend + 0.005) { await avisar(`El cobro (${fmtUSD(s)} USD) supera lo pendiente (${fmtUSD(pend)} USD).`); return; }
    const n = db.notas.find((x) => x.id === nota.id); if (!n) return;
    const fecha = $('#cobro-fecha').value || hoyISO(); const cobroId = uid(); const ahora = new Date().toISOString();
    validas.forEach((p) => {
      const a = { id: uid(), cobroId, fecha, metodo: p.metodo, monto: r2(p.monto), ref: p.ref, creado: ahora, por: quienSoy() };
      if (esMetodoBs(p.metodo)) { a.montoBs = r2(p.montoBs); a.tasa = Math.round(p.tasa * 10000) / 10000; }
      (n.abonos || (n.abonos = [])).push(a);
    });
    if (notaEdit?.id === n.id) notaEdit.abonos = JSON.parse(JSON.stringify(n.abonos));
    try { localStorage.setItem(METODO_KEY, validas[0].metodo); } catch { /* sin almacenamiento */ }
    cerrarModal();
    await guardar();
    pintarCobrar();
    const resta = pendienteNota(n);
    const como = validas.map((p) => `${nombreMetodo(p.metodo)} ${fmtUSD(p.monto)}`).join(' + ');
    toast(resta > 0 ? `Abono registrado (${como}). Quedan ${fmtUSD(resta)} USD.` : `Nota ${numNota(n.numero)} cobrada por completo (${como}).`);
  };
}

async function borrarAbono(notaId, abonoId) {
  const n = db.notas.find((x) => x.id === notaId); const a = n?.abonos?.find((x) => x.id === abonoId); if (!a) return;
  if (!await confirmar(`¿Eliminar el abono de ${fmtUSD(a.monto)} USD${detalleBs(a)} del ${fmtFecha(a.fecha)}?\n\nSale de la cuenta ${nombreMetodo(a.metodo)} y la nota ${numNota(n.numero)} vuelve a deberlo.`)) return;
  n.abonos = n.abonos.filter((x) => x.id !== abonoId);
  if (!n.abonos.length) delete n.abonos;
  if (notaEdit?.id === n.id) notaEdit.abonos = n.abonos ? JSON.parse(JSON.stringify(n.abonos)) : undefined;
  await guardar();
  pintarCobrar();
  toast('Abono eliminado');
}


// ---------- Resumen administrativo en Inicio (solo administrador) ----------
function resumenInicioHTML() {
  const mes = hoyISO().slice(0, 7);
  const r = resumenMes(mes);
  const deben = cuentasPorCobrar().filter((g) => g.pendiente > 0);
  const porCobrar = r2(deben.reduce((a, g) => a + g.pendiente, 0));
  const chip = (t) => `<span class="tj-chip">${t}</span>`;
  const boton = (attrs) => `${attrs} role="button" tabindex="0"`;
  return `<div class="card ini-admin">
    <div class="form-head">
      <h3 class="ini-tit">Administración · ${nombreMes(mes)}</h3>
      <button type="button" class="btn small ghost" data-ini-adm="resumen">Ver resumen completo</button>
    </div>
    <div class="tarjetas">
      ${tarjetaHTML({ icono: 'factura', titulo: 'Total facturado', monto: r.total, clase: 'tj-cuenta', attrs: boton('data-ini-adm="facturado" title="Ver las notas de entrega del mes"'), pie: chip(`${r.notas} nota${r.notas === 1 ? '' : 's'} · ver detalle`) })}
      ${tarjetaHTML({ icono: 'sube', titulo: 'Ganancia total', monto: r.ganancia, clase: 'tj-ok tj-cuenta', attrs: boton('data-ini-adm="resumen"'), pie: chip(`Margen ${pct(r.ganancia, r.total)} %`) })}
      ${tarjetaHTML({ icono: 'llave', titulo: 'Mano de obra', monto: r.mo, clase: 'tj-cuenta', attrs: boton('data-ini-adm="resumen"'), pie: chip('Técnicos $' + fmtUSD(r.comision)) })}
      ${tarjetaHTML({ icono: 'banco', titulo: 'Por cobrar', monto: porCobrar, clase: 'tj-cuenta', attrs: boton('data-ini-adm="cobrar"'), pie: chip(`${deben.length} cliente${deben.length === 1 ? '' : 's'}`) })}
    </div>
  </div>`;
}
function initResumenInicio() {
  const ini = $('#tab-inicio'); if (!ini) return;
  const ir = (e) => {
    const b = e.target.closest('[data-ini-adm]'); if (!b) return;
    const a = b.dataset.iniAdm;
    if (a === 'facturado') { detalleFacturado(hoyISO().slice(0, 7)); return; }
    admMes = hoyISO().slice(0, 7); admCuenta = null; admSub = a;
    $('.tab[data-tab="admin"]').click();
    pintarAdmin(); window.scrollTo(0, 0);
  };
  ini.addEventListener('click', ir);
  ini.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-ini-adm][role="button"]')) { e.preventDefault(); ir(e); } });
}

// ===================== EVENTOS =====================
function initNotas() {
  if (!db.notas) db.notas = [];
  if (!db.movimientos) db.movimientos = [];
  // Los datos cargados antes de que existiera este archivo se validan ahora
  normalizarNotas(db, {
    id: (v) => (typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v) ? v : null),
    fecha: (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null),
    num: (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null),
    lista: (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []),
  });
  const tn = $('#tab-notas'); const ta = $('#tab-admin');
  tn.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-nt]');
    if (!b) {
      const tr = e.target.closest('[data-ntid]'); if (!tr || notaEdit) return;
      const n = db.notas.find((x) => x.id === tr.dataset.ntid); if (!n) return;
      if (e.target.closest('[data-ntl="pdf"]')) return pdfNota(n);
      if (e.target.closest('[data-ntl="eliminar"]')) return eliminarNota(n);
      notaEdit = clonarNota(n);
      notaDirty = false; pintarEditorNota(); window.scrollTo(0, 0);
      return;
    }
    const a = b.dataset.nt;
    if (a === 'nueva') abrirNotaNueva();
    if (a === 'desde-rep') elegirOrigen('reparacion');
    if (a === 'desde-pres') elegirOrigen('presupuesto');
    if (a === 'volver') volverListaNotas();
    if (a === 'linea') { leerEditorNota(); notaEdit.items.push(lineaVacia()); notaDirty = true; pintarEditorNota(); $$('#nt-lineas [data-ni="desc"]').at(-1)?.focus(); }
    if (a === 'aceite') agregarAceiteNota();
    if (a === 'quitar') { leerEditorNota(); notaEdit.items.splice(Number(b.closest('tr').dataset.nl), 1); if (!notaEdit.items.length) notaEdit.items.push(lineaVacia()); notaDirty = true; pintarEditorNota(); }
    if (a === 'guardar') guardarNota();
    if (a === 'cerrar') cerrarNota();
    if (a === 'reabrir') reabrirNota();
    if (a === 'eliminar') eliminarNota();
    // Ver el PDF guarda la nota primero (si sigue abierta); si algo no es válido, avisa y no lo genera
    if (a === 'pdf') { if (notaEdit.estado !== 'cerrada') { if (!(await guardarNota(true))) return; } else leerEditorNota(); pdfNota(notaEdit); }
    if (a === 'a-reparacion') guardarNotaComoReparacion();
  });
  tn.addEventListener('input', (e) => {
    if (e.target.id === 'nt-buscar') { notaFiltro.q = e.target.value; pintarNotas(); const i = $('#nt-buscar'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); return; }
    if (e.target.id === 'nt-buscar-veh') {
      const res = buscarVehiculos(e.target.value).slice(0, 8);
      $('#nt-res-veh').innerHTML = res.map((v) => { const c = cliente(v.clienteId) || {}; return `<div class="resultado" data-ntveh="${v.id}"><div><strong>${esc(c.nombre || '—')}</strong><br><small>${esc(etiquetaVehiculo(v))} · ${esc(c.telefono || '')}</small></div><strong>${esc(v.placa)}</strong></div>`; }).join('');
      return;
    }
    if (!notaEdit) return;
    notaDirty = true;
    if (e.target.dataset.ni === 'desc') autoAltura(e.target);
    if (e.target.closest('#nt-lineas')) { actualizarTotalesNota(); revisarCostosNota(false); }
  });
  // Enter en cualquier línea agrega otra (igual que en presupuestos)
  tn.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.shiftKey || !e.target.closest('#nt-lineas tr[data-nl]')) return;
    e.preventDefault();
    leerEditorNota(); notaEdit.items.push(lineaVacia()); notaDirty = true;
    $('#nt-lineas').insertAdjacentHTML('beforeend', filaNotaHTML(notaEdit.items.at(-1), notaEdit.items.length - 1));
    $('#nt-lineas tr:last-child [data-ni="desc"]').focus();
    actualizarTotalesNota();
  });
  tn.addEventListener('change', (e) => {
    if (e.target.id === 'nt-filtro') { notaFiltro.estado = e.target.value; pintarNotas(); return; }
    if (!notaEdit) return;
    notaDirty = true;
    if (e.target.id === 'nt-tecnico') { const o = $('#nt-tecnico-otro'); o.hidden = e.target.value !== '__otro'; if (!o.hidden) o.focus(); }
    if (e.target.dataset.ni === 'unidad' || e.target.id === 'nt-tecnico' || e.target.id === 'nt-tecnico-otro') actualizarTotalesNota();
    // Al terminar de escribir un costo o un precio (salir del campo) se avisa si el costo supera el PVP
    if (['costo', 'pvp', 'unidad', 'cant'].includes(e.target.dataset.ni)) { if (e.target.dataset.ni !== 'unidad') actualizarTotalesNota(); revisarCostosNota(true); }
  });
  tn.addEventListener('click', (e) => {
    const r = e.target.closest('[data-ntveh]'); if (!r || !notaEdit) return;
    const v = vehiculo(r.dataset.ntveh); if (!v) return;
    const c = cliente(v.clienteId);
    leerEditorNota();
    Object.assign(notaEdit, { vehiculoId: v.id, cliente: c?.nombre || '', telefono: c?.telefono || '', vehiculo: `${v.marca} ${v.modelo}${v.anio ? ' ' + v.anio : ''} · ${v.placa}` });
    notaDirty = true; pintarEditorNota();
  });

  ta.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-adm]');
    if (!b) { const c = e.target.closest('[data-cuenta]'); if (c) { admSub = 'cuentas'; admCuenta = c.dataset.cuenta; pintarAdmin(); window.scrollTo(0, 0); } return; }
    const a = b.dataset.adm;
    if (a === 'tec') { admTec = admTec === b.dataset.tec ? null : b.dataset.tec; admSemana = null; pintarAdmin(); return; }
    if (a === 'semana') { admSemana = admSemana === b.dataset.lunes ? null : b.dataset.lunes; pintarAdmin(); return; }
    if (a === 'resumen' || a === 'cuentas' || a === 'cobrar') { admSub = a; admCuenta = null; pintarAdmin(); }
    if (a === 'facturado') { detalleFacturado(admMes); return; }
    if (a === 'mes-prev') { admMes = moverMes(admMes, -1); pintarAdmin(); }
    if (a === 'mes-next') { admMes = moverMes(admMes, 1); pintarAdmin(); }
    if (a === 'retirar') { e.stopPropagation(); formRetiro(b.dataset.cuenta); }
    if (a === 'pagar-tec') { e.stopPropagation(); formPagoTecnico(b.dataset.tec, b.dataset.lunes); return; }
    if (a === 'depositar') { e.stopPropagation(); formDeposito(b.dataset.cuenta); }
    if (a === 'ver-nota') {
      const n = db.notas.find((x) => x.id === b.dataset.ntid); if (!n) return;
      if (notaDirty && !await confirmarSinGuardar()) return;
      notaDirty = false;
      $('.tab[data-tab="notas"]').click();
      notaEdit = clonarNota(n); notaDirty = false; pintarEditorNota();
    }
    if (a === 'completar-bs') { const mov = movimientosCuenta(admCuenta)[Number(b.dataset.mi)]; if (mov) completarBs(mov); return; }
    if (a === 'borrar-retiro') {
      const m = db.movimientos.find((x) => x.id === b.dataset.mid); if (!m) return;
      const montoTxt = esMetodoBs(m.cuenta) && m.montoBs > 0 ? fmtMontoCuenta(m.cuenta, m.montoBs) : `${fmtUSD(m.monto)} USD`;
      const dep = m.tipo === 'deposito';
      if (!await confirmar(dep ? `¿Eliminar el saldo añadido de ${montoTxt} del ${fmtFecha(m.fecha)}? El saldo de la cuenta baja.` : `¿Eliminar el retiro de ${montoTxt} del ${fmtFecha(m.fecha)}? El saldo de la cuenta vuelve a subir.`)) return;
      db.movimientos = db.movimientos.filter((x) => x.id !== m.id);
      await guardar();
      toast(dep ? 'Saldo añadido eliminado' : 'Retiro eliminado');
    }
  });
  const tc = ta; // Cuentas por cobrar es una subpestaña de Administración
  tc.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-cxc]'); if (!b) return;
    const a = b.dataset.cxc;
    const n = db.notas.find((x) => x.id === b.dataset.ntid); if (!n) return;
    if (a === 'cobrar' || a === 'abonar') formCobro(n);
    if (a === 'borrar-abono') borrarAbono(n.id, b.dataset.abid);
    if (a === 'ver-nota') {
      if (notaDirty && !await confirmarSinGuardar()) return;
      notaDirty = false;
      $('.tab[data-tab="notas"]').click();
      notaEdit = clonarNota(n); notaDirty = false; pintarEditorNota(); window.scrollTo(0, 0);
    }
  });
  tc.addEventListener('input', (e) => {
    if (e.target.id !== 'cxc-buscar') return;
    cxcFiltro.q = e.target.value; pintarCobrar();
    const i = $('#cxc-buscar'); i.focus(); i.setSelectionRange(i.value.length, i.value.length);
  });
  tc.addEventListener('change', (e) => { if (e.target.id === 'cxc-pagadas') { cxcFiltro.pagadas = e.target.checked; pintarCobrar(); } });
  ta.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.tj-cuenta')) { e.preventDefault(); e.target.click(); } });
  ta.addEventListener('change', (e) => { if (e.target.id === 'adm-mes' && /^\d{4}-\d{2}$/.test(e.target.value)) { admMes = e.target.value; pintarAdmin(); } });
  window.addEventListener('beforeunload', (e) => { if (notaDirty) { e.preventDefault(); e.returnValue = ''; } });
  initResumenInicio();
  if (typeof renderInicio === 'function') renderInicio(); // muestra el resumen administrativo en Inicio
  renderNotas();
}

initNotas();
