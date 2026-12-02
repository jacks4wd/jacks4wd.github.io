/* Jacks4WD – Registro de clientes, cambios de aceite, recordatorios y citas.
 * Funciona sin instalar nada: se abre index.html en Chrome o Edge.
 * Los datos se guardan en la nube (Supabase); en modo local, en la carpeta conectada y,
 * como respaldo, en el almacenamiento del navegador.
 */

// ===================== CONFIGURACIÓN =====================
const CONFIG = {
  taller: 'Jacks4WD',
  codigoPais: '58',      // Venezuela
  mesesRecordatorio: 3,
  kmIntervalo: 6000,
  diasPorVencer: 15,
  archivoDatos: 'taller.json',
};

// Stickers fijos del taller que se imprimen desde Inicio (etiqueta completa 130 × 76 mm, horizontal).
// Para agregar otro aviso basta con sumar una entrada aquí.
const STICKERS_TALLER = {
  vidrios: {
    nombre: 'Secado de vidrios ahumados',
    linea: 'Secado de vidrios ahumados en proceso',
    aviso: 'NO BAJAR LOS VIDRIOS',
    plazo: 'POR 24 HORAS',
  },
};

// ---------- Mensajes de WhatsApp editables (⚙ Configuración → Citas y mensajes) ----------
// Se escriben con "variables" entre llaves que la app reemplaza al enviar.
const MENSAJES_INICIALES = {
  aceite: 'Hola {nombre}, el último cambio de aceite de tu vehículo {vehiculo} fue el {fecha} con {km}. ' +
    'Este servicio se recomienda cada 3 meses o 6.000 km.\n\n' +
    'En {taller} nos preocupamos por tu vehículo: revisa el kilometraje actual y agenda tu cita respondiendo a este mensaje.\n\n— {taller}',
  citaCliente: 'Hola {nombre}, te recordamos tu cita en {taller} el {fecha} a las {hora} para {motivo} de tu {vehiculo}.\n\n' +
    'Te esperamos en {direccion}. Si necesitas cambiar la fecha u hora, respóndenos este mensaje.\n\n— {taller}',
  citaEquipo: '*Cita agendada* — {taller}\nVehículo: {vehiculo} · {placa}\nFecha: {fecha} · {hora}\nMotivo: {motivo}',
  aprobacionEquipo: '{vehiculo} · {placa}\nTécnico: {tecnico}\n*Reparación aprobada:*\n{items}',
  reparacion: 'Hola {nombre}, han pasado 6 meses desde la última reparación de tu {vehiculo} ({fecha}). ' +
    'Para mantenerlo en óptimas condiciones te invitamos a una revisión de seguimiento, sin costo adicional.\n\n' +
    'Responde este mensaje para agendar tu cita.\n\n— {taller}',
};
const VARIABLES_MENSAJES = {
  aceite: ['nombre', 'vehiculo', 'placa', 'fecha', 'km', 'taller'],
  citaCliente: ['nombre', 'vehiculo', 'placa', 'fecha', 'hora', 'motivo', 'taller', 'direccion'],
  citaEquipo: ['vehiculo', 'placa', 'fecha', 'hora', 'motivo', 'taller'],
  reparacion: ['nombre', 'vehiculo', 'placa', 'fecha', 'taller'],
  aprobacionEquipo: ['vehiculo', 'placa', 'tecnico', 'items', 'numero', 'taller'],
};
const MOTIVOS_CITA_INICIALES = ['Cambio de aceite', 'Revisión general', 'Frenos', 'Suspensión', 'Diagnóstico', 'Presupuesto'];

function textoMensaje(clave) {
  const m = db.config?.mensajes?.[clave];
  return typeof m === 'string' && m.trim() ? m : MENSAJES_INICIALES[clave];
}
// Reemplaza {variable} por su valor; las variables vacías se quitan con su espacio
function rellenarMensaje(clave, vars) {
  const base = { taller: CONFIG.taller, direccion: typeof EMPRESA !== 'undefined' ? EMPRESA.direccion : '', ...vars };
  return textoMensaje(clave).replace(/\{(\w+)\}/g, (_, k) => (base[k] ?? '').toString()).replace(/ {2,}/g, ' ').replace(/ ([,.])/g, '$1');
}
function motivosCita() {
  const m = db.config?.motivosCita;
  return Array.isArray(m) && m.length ? m : MOTIVOS_CITA_INICIALES;
}

function mensajeRecordatorio(cliente, vehiculo, servicio) {
  return rellenarMensaje('aceite', {
    nombre: cliente.nombre, vehiculo: `${vehiculo.marca} ${vehiculo.modelo}`, placa: vehiculo.placa,
    fecha: fmtFecha(servicio.fecha), km: fmtKm(servicio.km),
  });
}

// Plantillas para el envío manual de mensajes (se pueden editar antes de enviar).
const PLANTILLAS = {
  recordatorio: { nombre: 'Recordatorio de cambio de aceite', texto: (c, v, s) => s ? mensajeRecordatorio(c, v, s) : null },
  libre: { nombre: 'Mensaje libre', texto: (c) => `Hola ${c.nombre}, \n\n— ${CONFIG.taller}` },
  prueba: { nombre: 'Mensaje de prueba', texto: (c) => `Hola ${c.nombre}, este es un mensaje de prueba del sistema de ${CONFIG.taller}.` },
};

// ---------- Aceites ----------
const MARCAS_ACEITE = ['Motul'];               // marcas preconfiguradas (más "Otra marca…")
const TIPOS_ACEITE = ['Mineral', 'Semi-sintético', 'Sintético'];
const VISCOSIDADES = ['0W-20', '0W-30', '0W-40', '5W-20', '5W-30', '5W-40', '10W-30', '10W-40', '15W-40', '15W-50', '20W-50'];
// Catálogo inicial (se puede editar y ampliar en la pestaña "Aceites").
const CATALOGO_INICIAL = [
  ['Motul', '4100 Turbolight', '10W-40', 'Semi-sintético'],
  ['Motul', '4100 Power', '15W-50', 'Semi-sintético'],
  ['Motul', '4100 Syn-nergy Spec', '10W-40', 'Semi-sintético'],
  ['Motul', '4100 Syn-nergy', '15W-40', 'Semi-sintético'],
  ['Motul', '8100 X-clean', '5W-30', 'Sintético'],
  ['Motul', '8100 X-clean', '5W-40', 'Sintético'],
  ['Motul', '8100 X-clean+', '5W-30', 'Sintético'],
  ['Motul', '8100 X-cess', '5W-30', 'Sintético'],
  ['Motul', '8100 X-cess', '5W-40', 'Sintético'],
  ['Motul', '8100 Eco-nergy', '0W-30', 'Sintético'],
  ['Motul', '8100 Eco-nergy', '5W-30', 'Sintético'],
  ['Motul', '8100 X-max', '0W-40', 'Sintético'],
];
// Fotos oficiales incluidas en img/aceites (se usan si el producto no tiene foto propia).
// Fotos predeterminadas: ver aceites-fotos.js
function fotoPredeterminada(a) { return fotoPredeterminadaAceite(a.marca, a.linea, a.viscosidad); }
function srcFoto(a) { return a.foto || fotoPredeterminada(a); }

function catalogoInicial() {
  return CATALOGO_INICIAL.map(([marca, linea, viscosidad, tipo], i) => ({ id: 'ac' + i + Math.random().toString(36).slice(2, 6), marca, linea, viscosidad, tipo, foto: '' }));
}

const TIPOS_CITA = ['Cambio de aceite', 'Revisión general', 'Frenos', 'Suspensión', 'Diagnóstico', 'Presupuesto', 'Otro'];

// ===================== ESTADO =====================
const LS_KEY = 'jacks4wd-db';
let db = vacio();
let dirHandle = null;
let fileHandle = null;

function vacio() {
  return { version: 1, actualizado: null, clientes: [], vehiculos: [], servicios: [], citas: [], mensajes: [], aceites: catalogoInicial(), presupuestos: [], revisiones: [], reparaciones: [], ingresos: [], notas: [], movimientos: [], config: {} };
}

// Estructura de puntos de revisión: solo claves seguras y tipos conocidos
function limpiarEstructura(e) {
  const CLAVE = /^[a-z0-9_]{1,40}$/;
  const TIPOS = ['normal', 'vida', 'medida', 'traseras', 'fugas', 'fluidos', 'botones'];
  const NIVELES = ['reemplazo', 'regular', 'bueno', 'na'];
  const txt = (v, max = 120) => String(v ?? '').slice(0, max);
  const vistos = new Set();
  const secciones = (lista) => (Array.isArray(lista) ? lista : []).filter((s) => s && typeof s === 'object').map((s) => ({
    t: txt(s.t),
    items: (Array.isArray(s.items) ? s.items : []).filter((it) => it && CLAVE.test(it.k) && !vistos.has(it.k) && vistos.add(it.k)).map((it) => {
      const out = { k: it.k, n: txt(it.n), tipo: TIPOS.includes(it.tipo) ? it.tipo : 'normal' };
      if (it.medida) out.medida = txt(it.medida);
      if (it.naTexto) out.naTexto = txt(it.naTexto, 40);
      if (out.tipo === 'traseras') { out.kTras = CLAVE.test(it.kTras) ? it.kTras : it.k + '_tras'; out.nTras = txt(it.nTras); }
      if (out.tipo === 'fugas' || out.tipo === 'fluidos') out.sub = (Array.isArray(it.sub) ? it.sub : []).filter((x) => x && CLAVE.test(x.k)).map((x) => ({ k: x.k, n: txt(x.n) }));
      if (out.tipo === 'botones') out.juego = CLAVE.test(it.juego) ? it.juego : '';
      return out;
    }),
  }));
  // Juegos de botones personalizados: cada botón tiene un texto y un nivel (color/grupo del diagnóstico)
  const juegos = (Array.isArray(e?.botones) ? e.botones : []).filter((j) => j && CLAVE.test(j.id)).slice(0, 50).map((j) => ({
    id: j.id, n: txt(j.n, 60),
    op: (Array.isArray(j.op) ? j.op : []).filter((o) => o && NIVELES.includes(o.g)).slice(0, 8).map((o) => ({ n: txt(o.n, 40), g: o.g })),
  }));
  return { basica: secciones(e?.basica), completa: secciones(e?.completa), botones: juegos };
}

// ===================== VALIDACIÓN DE DATOS =====================
// Se aplica a todo lo que se carga (archivo, navegador o copia importada) para que
// un archivo dañado o manipulado no pueda inyectar código en la página.
function normalizarDatos(data) {
  const d = Object.assign(vacio(), data && typeof data === 'object' ? data : {});
  const ID = /^[A-Za-z0-9_-]{1,64}$/;
  const FECHA = /^\d{4}-\d{2}-\d{2}$/;
  const id = (v) => (typeof v === 'string' && ID.test(v) ? v : null);
  const fecha = (v) => (typeof v === 'string' && FECHA.test(v) ? v : null);
  const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);
  const lista = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
  const nuevoId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  ['clientes', 'vehiculos', 'servicios', 'citas', 'mensajes', 'aceites', 'presupuestos', 'revisiones', 'reparaciones', 'ingresos', 'notas', 'movimientos'].forEach((k) => (d[k] = lista(d[k])));
  const todos = [...d.clientes, ...d.vehiculos, ...d.servicios, ...d.citas, ...d.mensajes, ...d.aceites, ...d.presupuestos, ...d.revisiones, ...d.reparaciones, ...d.ingresos, ...d.notas, ...d.movimientos];
  todos.forEach((x) => { if (!id(x.id)) x.id = nuevoId(); });

  d.vehiculos.forEach((v) => {
    v.clienteId = id(v.clienteId);
    // Clave del enlace público del historial (letras y números, difícil de adivinar)
    if (v.token !== undefined && !(typeof v.token === 'string' && /^[A-Za-z0-9]{24,64}$/.test(v.token))) delete v.token;
  });
  d.servicios.forEach((s) => {
    s.vehiculoId = id(s.vehiculoId); s.aceiteId = id(s.aceiteId) || '';
    s.fecha = fecha(s.fecha) || hoyISO(); s.recordatorioEnviado = fecha(s.recordatorioEnviado);
    s.km = num(s.km); s.proximoKm = num(s.proximoKm);
    s.creado = typeof s.creado === 'string' ? s.creado : '';
    // Documentos (presupuesto, reparación, nota) que originaron el servicio
    if (Array.isArray(s.docIds)) s.docIds = s.docIds.map(id).filter(Boolean).slice(0, 20); else delete s.docIds;
    if (s.origenDoc !== undefined) s.origenDoc = String(s.origenDoc || '').slice(0, 80);
  });
  d.citas.forEach((c) => {
    c.vehiculoId = id(c.vehiculoId); c.fecha = fecha(c.fecha) || hoyISO();
    if (!['pendiente', 'completada', 'cancelada'].includes(c.estado)) c.estado = 'pendiente';
    c.hora = /^\d{2}:\d{2}$/.test(c.hora || '') ? c.hora : '';
    c.avisoCliente = fecha(c.avisoCliente); c.avisoGrupo = fecha(c.avisoGrupo);
    c.motivoOtro = String(c.motivoOtro || '').slice(0, 120);
  });
  d.mensajes.forEach((m) => { m.vehiculoId = id(m.vehiculoId); m.reparacionId = id(m.reparacionId); m.fecha = fecha(m.fecha) || hoyISO(); m.creado = String(m.creado || ''); });
  d.aceites.forEach((a) => {
    // Fotos: solo imágenes incrustadas o las incluidas en img/aceites
    const f = String(a.foto || '');
    a.foto = /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(f) || /^img\/aceites\/[A-Za-z0-9._-]+$/.test(f) ? f : '';
  });
  // Configuración (puntos de revisión y técnicos)
  d.config = d.config && typeof d.config === 'object' ? d.config : {};
  if (d.config.revision) d.config.revision = limpiarEstructura(d.config.revision);
  if (d.config.garantias && typeof limpiarPoliza === 'function') d.config.garantias = limpiarPoliza(d.config.garantias);
  else delete d.config.garantias;
  if (Array.isArray(d.config.tecnicos)) d.config.tecnicos = d.config.tecnicos.map((t) => String(t || '').trim()).filter(Boolean).slice(0, 50);
  else delete d.config.tecnicos;
  if (d.config.mensajes && typeof d.config.mensajes === 'object') {
    const m = {};
    ['aceite', 'citaCliente', 'citaEquipo', 'reparacion', 'aprobacionEquipo'].forEach((k) => { if (typeof d.config.mensajes[k] === 'string') m[k] = d.config.mensajes[k].slice(0, 2000); });
    d.config.mensajes = m;
  } else delete d.config.mensajes;
  if (Array.isArray(d.config.motivosCita)) d.config.motivosCita = d.config.motivosCita.map((x) => String(x || '').trim().slice(0, 80)).filter((x) => x && x !== 'Otro').slice(0, 50);
  else delete d.config.motivosCita;
  if (Array.isArray(d.config.plantillasPres)) {
    d.config.plantillasPres = d.config.plantillasPres.filter((p) => p && typeof p === 'object' && id(p.id)).slice(0, 100).map((p) => ({
      id: p.id, nombre: String(p.nombre || '').slice(0, 120),
      items: (Array.isArray(p.items) ? p.items : []).map((x) => String(x || '').slice(0, 200)).filter(Boolean).slice(0, 100),
    }));
  } else delete d.config.plantillasPres;

  d.revisiones.forEach((r) => {
    if (r.estructura) r.estructura = limpiarEstructura(r.estructura);
    r.vehiculoId = id(r.vehiculoId); r.fecha = fecha(r.fecha) || hoyISO();
    r.numero = Math.max(0, Math.floor(num(r.numero) || 0));
    if (!['basica', 'completa'].includes(r.tipo)) r.tipo = 'basica';
    if (!['abierta', 'cerrada', 'cancelada'].includes(r.estado)) r.estado = 'abierta';
    r.fechaCierre = fecha(r.fechaCierre);
    r.tecnico = String(r.tecnico || ''); r.observaciones = String(r.observaciones || ''); r.km = num(r.km);
    r.diagnosticoEnviado = fecha(r.diagnosticoEnviado);
    const CLAVE = /^[a-z0-9_]{1,40}$/;
    const items = {};
    Object.entries(r.items && typeof r.items === 'object' ? r.items : {}).forEach(([k, it]) => {
      if (!CLAVE.test(k) || !it || typeof it !== 'object') return;
      const e = ['reemplazo', 'regular', 'bueno', 'na', 'si', 'no'].includes(it.e) ? it.e : '';
      const nivel = ['optimo', 'falta'].includes(it.nivel) ? it.nivel : '';
      const estadoF = ['optimo', 'reemplazar'].includes(it.estadoF) ? it.estadoF : '';
      if (!e && !nivel && !estadoF) return;
      const limpio = { e, nota: String(it.nota || ''), medida: String(it.medida || '') };
      if (nivel) limpio.nivel = nivel;
      if (estadoF) limpio.estadoF = estadoF;
      if (e && it.op) limpio.op = String(it.op).slice(0, 40); // texto del botón personalizado
      if (it.fugas && typeof it.fugas === 'object') { limpio.fugas = {}; Object.entries(it.fugas).forEach(([f, l]) => { if (CLAVE.test(f)) limpio.fugas[f] = String(l || ''); }); }
      items[k] = limpio;
    });
    r.items = items;
    const op = r.opciones && typeof r.opciones === 'object' ? r.opciones : {};
    const tras = {}; Object.entries(op.traseras || {}).forEach(([k, v]) => { if (CLAVE.test(k)) tras[k] = !!v; });
    r.opciones = { traseras: tras, fluidos: (Array.isArray(op.fluidos) ? op.fluidos : []).filter((f) => typeof f === 'string' && CLAVE.test(f)) };
  });
  d.presupuestos.forEach((p) => {
    p.revisionId = id(p.revisionId);
    p.vehiculoId = id(p.vehiculoId); p.fecha = fecha(p.fecha) || hoyISO();
    p.numero = Math.max(0, Math.floor(num(p.numero) || 0));
    if (!['pendiente', 'aprobado', 'rechazado'].includes(p.estado)) p.estado = 'pendiente';
    p.items = lista(p.items).map((it) => ({ ...it, cant: num(it.cant) ?? 0, precio: num(it.precio) }));
    p.reparacionId = id(p.reparacionId);
    if (p.origen && typeof p.origen === 'object') p.origen = { reparacionId: id(p.origen.reparacionId), presupuestoId: id(p.origen.presupuestoId) }; else delete p.origen;
    if (p.aprobacion && typeof p.aprobacion === 'object') {
      p.aprobacion = {
        fecha: fecha(p.aprobacion.fecha) || hoyISO(), tecnico: String(p.aprobacion.tecnico || ''), equipoInformado: fecha(p.aprobacion.equipoInformado),
        items: lista(p.aprobacion.items).map((it) => ({ cant: num(it.cant) ?? 0, unidad: String(it.unidad || ''), desc: String(it.desc || ''), sku: String(it.sku || ''), precio: num(it.precio) ?? 0, aprobado: !!it.aprobado })),
      };
    } else delete p.aprobacion;
  });
  d.reparaciones.forEach((r) => {
    r.presupuestoId = id(r.presupuestoId); r.vehiculoId = id(r.vehiculoId);
    r.fecha = fecha(r.fecha) || hoyISO();
    r.numero = Math.max(0, Math.floor(num(r.numero) || 0));
    r.presupuestoNumero = Math.max(0, Math.floor(num(r.presupuestoNumero) || 0));
    ['cliente', 'telefono', 'vehiculo', 'tecnico', 'notas', 'notaEntrega'].forEach((k) => (r[k] = String(r[k] || '')));
    if (r.estado === 'terminada') r.estado = 'culminado'; // nombre anterior
    if (!['reparacion', 'modificacion'].includes(r.tipo)) r.tipo = 'reparacion';
    if (!['en_proceso', 'culminado', 'cancelado'].includes(r.estado)) r.estado = 'en_proceso';
    r.fechaCierre = fecha(r.fechaCierre); r.cerradoPor = String(r.cerradoPor || '');
    r.items = lista(r.items).map((it) => ({ cant: num(it.cant) ?? 0, unidad: String(it.unidad || ''), desc: String(it.desc || ''), sku: String(it.sku || ''), estado: it.estado === 'aprobado' ? 'aprobado' : 'rechazado' }));
    r.ingresoId = id(r.ingresoId);
    // Registro de cambios en los datos del cliente/vehículo (también en reparaciones cerradas)
    r.cambiosDatos = lista(r.cambiosDatos).slice(0, 100).map((c) => ({ fecha: fecha(c.fecha) || hoyISO(), por: String(c.por || '').slice(0, 100), antes: { cliente: String(c.antes?.cliente || '').slice(0, 200), telefono: String(c.antes?.telefono || '').slice(0, 50), vehiculo: String(c.antes?.vehiculo || '').slice(0, 200), vehiculoId: id(c.antes?.vehiculoId) } }));
    if (!r.cambiosDatos.length) delete r.cambiosDatos;
    // Correcciones (versiones con el mismo número)
    r.version = Math.max(1, Math.floor(num(r.version) || 1));
    r.reemplazaA = id(r.reemplazaA);
    if (!r.reemplazaA) { r.version = 1; delete r.motivoCorreccion; delete r.corregidoPor; delete r.fechaCorreccion; }
    else { r.motivoCorreccion = String(r.motivoCorreccion || '').slice(0, 500); r.corregidoPor = String(r.corregidoPor || '').slice(0, 100); r.fechaCorreccion = fecha(r.fechaCorreccion); }
  });
  d.presupuestos.forEach((p) => { p.ingresoId = id(p.ingresoId); if (p.noRegistrar !== true) delete p.noRegistrar; if (p.sinGarantia !== true) delete p.sinGarantia; });
  // Aceite vendido para llevar: ese trabajo no genera servicio de cambio de aceite
  [...d.presupuestos, ...d.reparaciones, ...(Array.isArray(d.notas) ? d.notas : [])].forEach((x) => { if (x && x.sinServicioAceite !== true) delete x.sinServicioAceite; });
  d.ingresos.forEach((x) => {
    x.vehiculoId = id(x.vehiculoId); x.presupuestoId = id(x.presupuestoId); x.reparacionId = id(x.reparacionId);
    x.fecha = fecha(x.fecha) || hoyISO();
    x.numero = Math.max(0, Math.floor(num(x.numero) || 0));
    if (!['diagnostico', 'reparacion', 'modificacion'].includes(x.categoria)) x.categoria = 'diagnostico';
    if (!['abierta', 'cerrada', 'cancelada'].includes(x.estado)) x.estado = 'abierta';
    ['motivo', 'descripcion', 'tecnico'].forEach((k) => (x[k] = String(x[k] || '').slice(0, 5000)));
  });
  if (typeof normalizarNotas === 'function') normalizarNotas(d, { id, fecha, num, lista }); // notas.js
  return d;
}

// ===================== UTILIDADES =====================
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const soloDigitos = (s) => String(s ?? '').replace(/\D/g, '');

function hoyISO() { return isoDe(new Date()); }
function isoDe(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function parseISO(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
function sumarDias(iso, n) { const d = parseISO(iso); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function fmtFecha(s) { if (!s) return '—'; const [y, m, d] = s.split('-'); return `${d}/${m}/${y}`; }
function sumarMeses(iso, n) {
  const d = parseISO(iso); const dia = d.getDate();
  d.setDate(1); d.setMonth(d.getMonth() + n);
  const ultimo = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(dia, ultimo));
  return isoDe(d);
}
function diasEntre(a, b) { return Math.round((parseISO(b) - parseISO(a)) / 86400000); }
function fmtKm(n) { return n || n === 0 ? Number(n).toLocaleString('es-VE') + ' km' : '—'; }
// KM se escribe con o sin puntos (150.000 / 150000); solo cuentan los dígitos.
function parseKm(s) { const d = soloDigitos(s); return d ? Number(d) : NaN; }
function fmtNum(n) { return Number.isFinite(n) ? n.toLocaleString('es-VE') : ''; }

function telWhatsApp(tel) {
  let d = soloDigitos(tel);
  // Número internacional escrito con "+" o "00": se respeta tal cual.
  if (String(tel).trim().startsWith('+')) return d;
  if (d.startsWith('00')) return d.slice(2);
  if (d.startsWith(CONFIG.codigoPais) && d.length > 10) return d;
  if (d.startsWith('0')) d = d.slice(1);
  return CONFIG.codigoPais + d;
}

// ---------- Abrir WhatsApp ----------
// Cada dispositivo elige qué WhatsApp usar (se recuerda en ese dispositivo):
//   business → WhatsApp Business (por defecto en teléfonos y tablets)
//   normal   → WhatsApp normal / WhatsApp Web (wa.me)
const ES_IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const ES_ANDROID = /Android/i.test(navigator.userAgent);
const ES_MOVIL = ES_IOS || ES_ANDROID;
const WA_KEY = 'jacks4wd-whatsapp';
function preferenciaWhatsApp() {
  try { return localStorage.getItem(WA_KEY) || (ES_MOVIL ? 'business' : 'normal'); } catch { return ES_MOVIL ? 'business' : 'normal'; }
}
function abrirWhatsApp(tel, texto) {
  const num = tel ? telWhatsApp(tel) : '';
  const t = encodeURIComponent(texto || '');
  const pref = preferenciaWhatsApp();
  let url;
  if (pref === 'business' && ES_ANDROID) {
    // Android: abrir directamente la app WhatsApp Business (paquete com.whatsapp.w4b)
    url = `intent://send?${num ? 'phone=' + num + '&' : ''}text=${t}#Intent;scheme=whatsapp;package=com.whatsapp.w4b;end`;
  } else if (pref === 'business' && ES_IOS) {
    url = `whatsapp-business://send?${num ? 'phone=' + num + '&' : ''}text=${t}`;
  } else {
    url = `https://wa.me/${num}?text=${t}`;
  }
  if (ES_MOVIL) window.location.href = url; // en móviles abre la app directamente
  else window.open(url, '_blank', 'noopener');
}

// Menú pequeño para cambiar un estado desde un listado (se abre junto al botón)
function menuEstado(ancla, opciones, alElegir) {
  $('#menu-estado')?.remove();
  const m = document.createElement('div');
  m.id = 'menu-estado'; m.className = 'menu-estado';
  m.innerHTML = opciones.map((o) => `<button type="button" data-v="${esc(o.valor)}" class="estado-op ${esc(o.clase || '')}" ${o.actual ? 'disabled' : ''}>${esc(o.texto)}${o.actual ? ' (actual)' : ''}</button>`).join('');
  document.body.appendChild(m);
  const r = ancla.getBoundingClientRect();
  m.style.top = (window.scrollY + r.bottom + 4) + 'px';
  m.style.left = Math.max(8, Math.min(window.scrollX + r.left, window.scrollX + document.documentElement.clientWidth - m.offsetWidth - 8)) + 'px';
  const cerrar = (e) => { if (e && m.contains(e.target)) return; m.remove(); document.removeEventListener('click', cerrar, true); };
  setTimeout(() => document.addEventListener('click', cerrar, true), 0);
  m.onclick = (e) => { const b = e.target.closest('[data-v]'); if (!b || b.disabled) return; m.remove(); document.removeEventListener('click', cerrar, true); alElegir(b.dataset.v); };
}

// ---------- Ventanas propias de la app (reemplazan alert/confirm/prompt del navegador,
// que muestran "<dirección> dice:" y no se pueden personalizar) ----------
const colaDialogos = [];
let dialogoActivo = false;
function mostrarDialogo(op) {
  return new Promise((resolver) => { colaDialogos.push({ op, resolver }); siguienteDialogo(); });
}
function siguienteDialogo() {
  if (dialogoActivo || !colaDialogos.length) return;
  dialogoActivo = true;
  const { op, resolver } = colaDialogos.shift();
  const d = $('#dialogo');
  $('#dialogo-titulo').textContent = op.titulo || (op.tipo === 'confirmar' ? 'Confirmar' : 'Aviso');
  $('#dialogo-texto').textContent = op.texto || '';
  const campo = $('#dialogo-campo');
  campo.innerHTML = op.tipo === 'dato' ? `<label>${esc(op.etiqueta || '')}<input id="dialogo-input" value="${esc(op.valor || '')}" placeholder="${esc(op.placeholder || '')}"></label>` : '';
  const si = $('#dialogo-si'); const no = $('#dialogo-no');
  si.textContent = op.si || (op.tipo === 'aviso' ? 'Entendido' : 'Aceptar');
  no.textContent = op.no || 'Cancelar';
  no.hidden = op.tipo === 'aviso';
  si.className = 'btn ' + (op.peligro ? 'danger' : 'primary');
  let listo = false;
  const fin = (valor) => {
    if (listo) return; listo = true;
    if (d.open) d.close();
    dialogoActivo = false; resolver(valor); setTimeout(siguienteDialogo, 0);
  };
  $('#dialogo-form').onsubmit = (e) => {
    e.preventDefault();
    if (op.tipo === 'dato') { const v = $('#dialogo-input').value.trim(); if (!v) { $('#dialogo-input').focus(); return; } fin(v); }
    else fin(true);
  };
  no.onclick = () => fin(op.tipo === 'dato' ? null : false);
  d.oncancel = (e) => { e.preventDefault(); fin(op.tipo === 'dato' ? null : (op.tipo === 'aviso' ? true : false)); };
  d.showModal();
  setTimeout(() => (op.tipo === 'dato' ? $('#dialogo-input') : si).focus(), 30);
}
// confirmar('¿…?') → true / false
function confirmar(texto, opciones = {}) {
  return mostrarDialogo({ tipo: 'confirmar', texto, ...opciones });
}
// Aviso informativo (no detiene el código; se usa en lugar de alert)
function avisar(texto, opciones = {}) { return mostrarDialogo({ tipo: 'aviso', texto, ...opciones }); }
window.alert = (texto) => { avisar(String(texto ?? '')); };
// Pide un dato en una ventana (devuelve el texto, o null si se cancela)
function pedirDato({ titulo, texto, etiqueta, valor = '', placeholder = '', boton = 'Aceptar' }) {
  return mostrarDialogo({ tipo: 'dato', titulo, texto: texto ? texto.replace(/<[^>]+>/g, '') : '', etiqueta, valor, placeholder, si: boton });
}
// Reemplazo de prompt(): pide un texto corto
function pedirTexto(etiqueta, valor = '') {
  return pedirDato({ titulo: 'Dato requerido', etiqueta, valor });
}
// Aviso estándar de cambios sin guardar
const AVISO_SIN_GUARDAR = 'Tienes cambios sin guardar en esta pestaña. Si sales ahora se perderán.';
function confirmarSinGuardar() {
  return confirmar(AVISO_SIN_GUARDAR, { titulo: 'Aviso', si: 'Salir sin guardar', no: 'Seguir editando', peligro: true });
}

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), 2600);
}

// Relaciones
const cliente = (id) => db.clientes.find((c) => c.id === id);
const vehiculo = (id) => db.vehiculos.find((v) => v.id === id);
const serviciosDe = (vid) => db.servicios.filter((s) => s.vehiculoId === vid).sort((a, b) => b.fecha.localeCompare(a.fecha) || b.creado.localeCompare(a.creado));
const ultimoServicio = (vid) => serviciosDe(vid)[0];

function estadoVehiculo(vid) {
  const s = ultimoServicio(vid);
  if (!s) return { clave: 'sin', texto: 'Sin servicios', vence: null };
  const vence = sumarMeses(s.fecha, CONFIG.mesesRecordatorio);
  const dias = diasEntre(hoyISO(), vence);
  if (dias <= 0) return { clave: 'vencido', texto: 'Vencido', vence, dias };
  if (dias <= CONFIG.diasPorVencer) return { clave: 'pronto', texto: `Vence en ${dias} d`, vence, dias };
  return { clave: 'aldia', texto: 'Al día', vence, dias };
}

// ===================== ALMACENAMIENTO =====================
// IndexedDB solo para recordar la carpeta conectada entre sesiones.
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('jacks4wd', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function idbGet(k) { try { const d = await idb(); return await new Promise((res) => { const r = d.transaction('kv').objectStore('kv').get(k); r.onsuccess = () => res(r.result); r.onerror = () => res(null); }); } catch { return null; } }
async function idbSet(k, v) { try { const d = await idb(); d.transaction('kv', 'readwrite').objectStore('kv').put(v, k); } catch { /* ignorar */ } }

const soportaCarpeta = 'showDirectoryPicker' in window;

function setEstado(texto, clase) {
  const p = $('#estado-datos'); p.textContent = texto; p.className = 'pill ' + (clase || '');
}

async function abrirArchivoEnCarpeta(handle) {
  dirHandle = handle;
  fileHandle = await dirHandle.getFileHandle(CONFIG.archivoDatos, { create: true });
  const texto = await (await fileHandle.getFile()).text();
  if (texto.trim()) {
    db = normalizarDatos(JSON.parse(texto));
  } else {
    // Archivo nuevo: si había datos en el navegador, los pasamos al archivo.
    const local = leerLocal();
    if (local && (local.clientes.length || local.citas.length)) db = local;
    await guardar(false);
  }
  setEstado(`Guardando en ${dirHandle.name}/${CONFIG.archivoDatos}`, 'ok');
  $('#btn-conectar').textContent = 'Cambiar carpeta';
  renderTodo();
}

async function conectarCarpeta() {
  if (!soportaCarpeta) {
    alert('Este navegador no permite guardar en una carpeta. Usa Google Chrome o Microsoft Edge.\n\nMientras tanto los datos se guardan en el navegador; usa "Exportar copia" con frecuencia.');
    return;
  }
  try {
    const h = await window.showDirectoryPicker({ id: 'jacks4wd-datos', mode: 'readwrite' });
    await idbSet('dir', h);
    await abrirArchivoEnCarpeta(h);
    toast('Carpeta conectada');
  } catch (e) {
    if (e.name !== 'AbortError') { console.error(e); alert('No se pudo abrir la carpeta: ' + e.message); }
  }
}

async function reconectar() {
  if (!soportaCarpeta) return false;
  const h = await idbGet('dir');
  if (!h) return false;
  const perm = await h.queryPermission({ mode: 'readwrite' });
  if (perm === 'granted') { await abrirArchivoEnCarpeta(h); return true; }
  // Necesita un clic del usuario para volver a dar permiso.
  setEstado('Haz clic en "Reconectar" para usar tu carpeta', 'warn');
  const btn = $('#btn-conectar');
  btn.textContent = `Reconectar (${h.name})`;
  btn.onclick = async () => {
    try {
      if ((await h.requestPermission({ mode: 'readwrite' })) === 'granted') {
        await abrirArchivoEnCarpeta(h);
        btn.onclick = conectarCarpeta;
      }
    } catch (e) { console.error(e); conectarCarpeta(); }
  };
  return true;
}

function leerLocal() {
  try { const t = localStorage.getItem(LS_KEY); return t ? normalizarDatos(JSON.parse(t)) : null; } catch { return null; }
}

const MODO_NUBE = typeof NUBE_CONFIG !== 'undefined' && !!NUBE_CONFIG.url;

async function guardar(render = true) {
  db.actualizado = new Date().toISOString();
  // Modo nube: cada cambio se sube a Supabase (nube.js); no se guarda copia en el dispositivo
  if (MODO_NUBE && typeof Nube !== 'undefined') {
    if (render) renderTodo();
    await Nube.sincronizar();
    return;
  }
  const json = JSON.stringify(db, null, 2);
  try { localStorage.setItem(LS_KEY, json); } catch { /* sin espacio */ }
  if (fileHandle) {
    try {
      const w = await fileHandle.createWritable();
      await w.write(json); await w.close();
    } catch (e) {
      console.error(e);
      setEstado('Error al guardar en la carpeta', 'warn');
      toast('No se pudo guardar en la carpeta. Los datos quedaron en el navegador.');
    }
  }
  if (render) renderTodo();
}

function exportar() {
  const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `jacks4wd-respaldo-${hoyISO()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function importar(file) {
  try {
    const data = JSON.parse(await file.text());
    if (!Array.isArray(data.clientes) || !Array.isArray(data.vehiculos)) throw new Error('Formato no válido');
    if (!await confirmar(`Esto reemplazará los datos actuales por los del archivo (${data.clientes.length} clientes). ¿Continuar?`)) return;
    db = normalizarDatos(data);
    await guardar();
    toast('Copia importada');
  } catch (e) { alert('No se pudo importar: ' + e.message); }
}

// ===================== PESTAÑAS =====================
function irA(tab) {
  // "Nuevo registro" y "Registros" ahora son subpestañas de "Servicios"
  if (tab === 'nuevo' || tab === 'registros') { irSubtabSv(tab === 'nuevo' ? 'nuevo' : 'historial'); tab = 'servicios'; }
  $$('.tab').forEach((b) => {
    const activa = b.dataset.tab === tab;
    b.classList.toggle('active', activa);
    if (activa) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  $$('.panel').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + tab));
  window.scrollTo(0, 0);
}
// Servicios: listado de cambios de aceite ("historial") o formulario ("nuevo")
let svDirty = false;
function irSubtabSv(cual) {
  $('#sv-nuevo').hidden = cual !== 'nuevo';
  $('#sv-historial').hidden = cual !== 'historial';
  if (cual === 'historial') renderRegistros();
}
async function nuevoCambioAceite(vid = null) {
  if (svDirty && !(await confirmarSinGuardar())) return;
  limpiarFormulario();
  irA('servicios'); irSubtabSv('nuevo');
  if (vid) seleccionarVehiculo(vid); else $('#buscar-nuevo').focus();
}
async function volverListaSv() {
  if (svDirty && !(await confirmarSinGuardar())) return;
  limpiarFormulario();
  irSubtabSv('historial');
}
// Muestra la parte de cliente según el modo: buscar, seleccionado, nuevo u otro vehículo
function modoClienteSv(modo) {
  // Al volver a "buscar" se muestra el módulo común de cliente nuevo, cerrado y vacío
  if (modo === 'buscar' && $('#sv-crear')) $('#sv-crear').innerHTML = camposClienteNuevoHTML({}, 'sv-nuevo-cliente');
  $('#sv-buscar-box').hidden = modo !== 'buscar';
  $('#seleccion-actual').hidden = !(modo === 'seleccionado' || modo === 'otro');
  $('#sv-datos-cliente').hidden = !(modo === 'nuevo' || modo === 'otro');
  $('#sv-fs-cliente').hidden = modo === 'otro';
}

// ===================== BÚSQUEDA =====================
function buscarVehiculos(q) {
  const t = norm(q).trim();
  if (!t) return [];
  const td = soloDigitos(q);
  return db.vehiculos.filter((v) => {
    const c = cliente(v.clienteId) || {};
    const texto = norm([c.nombre, v.placa, v.marca, v.modelo, v.color].join(' '));
    return texto.includes(t) || (td.length >= 3 && soloDigitos(c.telefono).includes(td));
  });
}

// ---------- Otro vehículo para un cliente ya registrado (citas, revisiones, presupuestos) ----------
function camposVehiculoHTML(d = {}) {
  return `<div class="grid campos-veh">
    <label>Marca *<input data-veh="marca" value="${esc(d.marca || '')}" list="lista-marcas"></label>
    <label>Modelo *<input data-veh="modelo" value="${esc(d.modelo || '')}"></label>
    <label>Placa *<input data-veh="placa" class="upper" value="${esc(d.placa || '')}"></label>
    <label>Año <span class="opt">(opcional)</span><input data-veh="anio" value="${esc(d.anio || '')}" inputmode="numeric" maxlength="4"></label>
    <label>Color <span class="opt">(opcional)</span><input data-veh="color" value="${esc(d.color || '')}"></label>
  </div>`;
}
// Campos de "cliente nuevo" ocultos tras el botón "+ Crear nuevo cliente".
// Si ya tienen datos escritos (p. ej. al repintar) se muestran abiertos.
// ===================== MÓDULO ÚNICO "CREAR NUEVO CLIENTE" =====================
// Es el mismo en todas las pestañas: botón "+ Crear nuevo cliente" → datos del cliente y su
// vehículo → "Registrar cliente y usarlo". Al registrarlo se avisa a la pestaña con el evento
// "cliente-registrado" (detalle: { vid, cid }) para que lo use en lo que se está creando.
// op: { abierto, cancelar (true), boton, vehiculoOpcional, placaOpcional }
// placaOpcional (Citas): el vehículo se puede registrar solo con marca y modelo; la placa se agrega después.
function camposClienteNuevoHTML(n = {}, idGrid = '', op = {}) {
  const abierto = op.abierto || Object.values(n || {}).some((x) => String(x || '').trim());
  const vo = !!op.vehiculoOpcional; const po = vo || !!op.placaOpcional;
  const campo = (k, etq, extra = '') => `<label>${etq}<input data-nuevo="${k}" value="${esc(n[k] || '')}" ${extra}></label>`;
  return `<div class="crear-cliente-box" data-veh-opcional="${vo ? 1 : 0}" data-placa-opcional="${op.placaOpcional ? 1 : 0}">
    <button type="button" class="btn small ghost btn-crear-cliente" data-crear-cliente ${abierto ? 'hidden' : ''}>+ Crear nuevo cliente</button>
    <div class="nuevo-cliente-campos" ${abierto ? '' : 'hidden'}>
      <div class="form-head u-m-10-0-4"><strong>Cliente nuevo</strong>${op.cancelar === false ? '' : '<button type="button" class="btn tiny ghost" data-cancelar-cliente>Cancelar</button>'}</div>
      <div class="grid" ${idGrid ? `id="${esc(idGrid)}"` : ''}>
        ${campo('nombre', 'Nombre *')}
        ${campo('telefono', 'Teléfono *', 'placeholder="0414-1234567" inputmode="tel"')}
        ${campo('marca', `Marca ${vo ? '<span class="opt">(opcional)</span>' : '*'}`, 'list="lista-marcas"')}
        ${campo('modelo', `Modelo ${vo ? '<span class="opt">(opcional)</span>' : '*'}`)}
        ${campo('placa', `Placa ${po ? `<span class="opt">(opcional${op.placaOpcional ? ', se puede agregar después' : ''})</span>` : '*'}`, 'class="upper"')}
        ${campo('anio', 'Año <span class="opt">(opcional)</span>', 'inputmode="numeric" maxlength="4"')}
        ${campo('color', 'Color <span class="opt">(opcional)</span>')}
      </div>
      <div class="actions u-jc-start u-mt8">
        <button type="button" class="btn small primary" data-registrar-cliente>${esc(op.boton || 'Registrar cliente y usarlo')}</button>
      </div>
    </div>
  </div>`;
}
const datosBloqueCliente = (box) => { const d = {}; box.querySelectorAll('[data-nuevo]').forEach((i) => (d[i.dataset.nuevo] = i.value.trim())); return d; };
const bloqueClienteConDatos = (box) => !!box && Object.values(datosBloqueCliente(box)).some(Boolean);

// Registra el cliente (y su vehículo) escrito en el bloque. Devuelve { vid, cid } o null.
async function registrarClienteDeBloque(box) {
  const d = datosBloqueCliente(box);
  const vehOpcional = box.dataset.vehOpcional === '1';
  if (!d.nombre) { alert('Escribe el nombre del cliente.'); box.querySelector('[data-nuevo="nombre"]')?.focus(); return null; }
  if (soloDigitos(d.telefono).length < 10) { alert('Revisa el teléfono: debe tener al menos 10 dígitos (ej. 0414-1234567).'); box.querySelector('[data-nuevo="telefono"]')?.focus(); return null; }
  const placaOpcional = box.dataset.placaOpcional === '1';
  const conVehiculo = d.marca || d.modelo || d.placa || d.anio || d.color;
  if ((!vehOpcional || conVehiculo) && (!d.marca || !d.modelo || (!d.placa && !placaOpcional))) {
    alert(placaOpcional ? 'Para registrar el vehículo escribe al menos la marca y el modelo (la placa se puede agregar después), o deja los datos del vehículo en blanco.'
      : vehOpcional ? 'Para registrar el vehículo completa marca, modelo y placa (o deja los datos del vehículo en blanco).' : 'Completa la marca, el modelo y la placa del vehículo.');
    return null;
  }
  let vid = null; let cid = null;
  if (conVehiculo) {
    vid = await obtenerVehiculoNuevo(d); if (!vid) return null; // avisa si la placa o el teléfono ya existen
    cid = vehiculo(vid).clienteId;
  } else {
    const existente = db.clientes.find((c) => telWhatsApp(c.telefono) === telWhatsApp(d.telefono));
    if (existente && await confirmar(`Ya existe un cliente con ese teléfono: ${existente.nombre}.\n¿Usar ese cliente?`)) cid = existente.id;
    else if (existente) return null;
    else { cid = uid(); db.clientes.push({ id: cid, nombre: d.nombre, telefono: d.telefono, creado: new Date().toISOString() }); }
  }
  await guardar(false);
  toast(`Cliente registrado: ${cliente(cid)?.nombre || d.nombre}`);
  return { vid, cid };
}

document.addEventListener('click', async (e) => {
  const reg = e.target.closest('[data-registrar-cliente]');
  if (reg) {
    const box = reg.closest('.crear-cliente-box'); if (!box) return;
    reg.disabled = true;
    try {
      const r = await registrarClienteDeBloque(box);
      if (r) box.dispatchEvent(new CustomEvent('cliente-registrado', { bubbles: true, detail: r }));
    } finally { reg.disabled = false; }
    return;
  }
  const abrir = e.target.closest('[data-crear-cliente]');
  const cerrar = e.target.closest('[data-cancelar-cliente]');
  if (!abrir && !cerrar) return;
  const box = (abrir || cerrar).closest('.crear-cliente-box'); if (!box) return;
  const campos = box.querySelector('.nuevo-cliente-campos');
  if (cerrar) campos.querySelectorAll('input').forEach((i) => (i.value = ''));
  campos.hidden = !!cerrar;
  box.querySelector('[data-crear-cliente]').hidden = !cerrar;
  if (abrir) campos.querySelector('input')?.focus();
});
function leerCamposVehiculo(cont) {
  const d = {};
  cont.querySelectorAll('[data-veh]').forEach((i) => (d[i.dataset.veh] = i.value.trim()));
  return d;
}
// Crea el vehículo para el cliente (o reutiliza el de la misma placa). Devuelve su id o null.
async function crearVehiculoCliente(clienteId, d) {
  if (!d.marca || !d.modelo || !d.placa) { alert('Completa marca, modelo y placa del vehículo.'); return null; }
  const placa = d.placa.toUpperCase().replace(/\s+/g, '');
  const existente = db.vehiculos.find((v) => v.placa === placa);
  if (existente) {
    if (existente.clienteId === clienteId) return existente.id;
    const c = cliente(existente.clienteId);
    if (!await confirmar(`La placa ${placa} ya está registrada a nombre de ${c?.nombre || 'otro cliente'} (${existente.marca} ${existente.modelo}).\n¿Usar ese vehículo de todas formas?`)) return null;
    return existente.id;
  }
  const v = { id: uid(), clienteId, marca: d.marca, modelo: d.modelo, placa, anio: d.anio || '', color: d.color || '', creado: new Date().toISOString() };
  db.vehiculos.push(v);
  return v.id;
}

function etiquetaVehiculo(v) {
  const extra = [v.anio, v.color].filter(Boolean).join(' · ');
  return `${v.marca} ${v.modelo}${extra ? ' (' + extra + ')' : ''}`;
}

// ===================== CAMPOS DE ACEITE =====================
const aceitePorId = (id) => id && db.aceites.find((a) => a.id === id);

function resumenAceite(s) {
  if (!s) return '';
  if (!s.aceiteMarca && !s.aceiteViscosidad) return s.aceite || '';
  return [s.aceiteMarca, s.aceiteLinea, s.aceiteViscosidad].filter(Boolean).join(' ') + (s.aceiteTipo ? ' · ' + s.aceiteTipo : '');
}

function fotoAceiteHTML(s, clase = 'aceite-thumb') {
  const a = aceitePorId(s?.aceiteId || s?.id);
  const src = a && srcFoto(a);
  return src ? `<img class="${clase}" loading="lazy" decoding="async" src="${esc(src)}" alt="${esc(a.marca + ' ' + a.linea)}">` : '';
}

function camposAceiteHTML() {
  return `<div class="grid">
    <label>Marca *<select name="aceiteMarcaSel">${MARCAS_ACEITE.map((m) => `<option>${m}</option>`).join('')}<option value="__otra">Otra marca…</option></select></label>
    <label class="campo-otra" hidden>Escribe la marca *<input name="aceiteMarcaOtra" list="lista-marcas-aceite"></label>
    <label>Producto / línea <span class="opt">(opcional)</span><select name="aceiteId"></select></label>
    <label class="campo-manual">Viscosidad *<input name="viscosidad" required list="lista-viscosidades" placeholder="Ej: 10W-40" class="upper"></label>
    <label class="campo-manual">Tipo *<select name="aceiteTipo" required><option value="">Selecciona…</option>${TIPOS_ACEITE.map((t) => `<option>${t}</option>`).join('')}</select></label>
  </div>
  <div class="aceite-foto" hidden></div>`;
}

// Prepara un contenedor con camposAceiteHTML(); devuelve { set(servicio), refrescar(), leer() }.
function prepararAceite(cont) {
  cont.innerHTML = camposAceiteHTML();
  const q = (n) => cont.querySelector(`[name="${n}"]`);
  const marcaActual = () => (q('aceiteMarcaSel').value === '__otra' ? q('aceiteMarcaOtra').value.trim() : q('aceiteMarcaSel').value);
  const pintarFoto = () => {
    const a = aceitePorId(q('aceiteId').value); const box = cont.querySelector('.aceite-foto');
    box.hidden = !a;
    // Producto del catálogo: viscosidad y tipo vienen fijos; solo se escriben con "Otro"
    cont.querySelectorAll('.campo-manual').forEach((l) => (l.hidden = !!a));
    if (a) { q('viscosidad').value = a.viscosidad; q('aceiteTipo').value = a.tipo; }
    if (a) box.innerHTML = (srcFoto(a) ? `<img class="aceite-thumb grande" src="${esc(srcFoto(a))}" alt="">` : '<span class="sin-foto">Sin foto</span>') +
      `<div><strong>${esc(a.marca)} ${esc(a.linea)} ${esc(a.viscosidad)}</strong><br><small>${esc(a.tipo)}</small></div>`;
  };
  const pintarProductos = (selId = q('aceiteId').value) => {
    const marca = norm(marcaActual());
    const prods = db.aceites.filter((a) => marca && norm(a.marca) === marca)
      .sort((a, b) => (a.linea + a.viscosidad).localeCompare(b.linea + b.viscosidad));
    q('aceiteId').innerHTML = `<option value="">${prods.length ? 'Otro… (escribir viscosidad y tipo)' : '— Sin productos de esta marca —'}</option>` +
      prods.map((a) => `<option value="${a.id}" ${a.id === selId ? 'selected' : ''}>${esc(a.linea)} ${esc(a.viscosidad)}</option>`).join('');
    pintarFoto();
  };
  const toggleOtra = () => {
    const otra = q('aceiteMarcaSel').value === '__otra';
    cont.querySelector('.campo-otra').hidden = !otra; q('aceiteMarcaOtra').required = otra;
  };
  q('aceiteMarcaSel').onchange = () => { toggleOtra(); pintarProductos(''); };
  q('aceiteMarcaOtra').oninput = () => pintarProductos('');
  q('aceiteId').onchange = () => {
    const a = aceitePorId(q('aceiteId').value);
    if (a) { q('viscosidad').value = a.viscosidad; q('aceiteTipo').value = a.tipo; }
    pintarFoto();
  };
  return {
    set(s) {
      const marca = s?.aceiteMarca || MARCAS_ACEITE[0];
      const conocida = MARCAS_ACEITE.find((m) => norm(m) === norm(marca));
      q('aceiteMarcaSel').value = conocida || '__otra';
      q('aceiteMarcaOtra').value = conocida ? '' : marca;
      toggleOtra();
      pintarProductos(s?.aceiteId || '');
      q('viscosidad').value = s?.aceiteViscosidad || '';
      q('aceiteTipo').value = s?.aceiteTipo || '';
      pintarFoto();
    },
    refrescar() { pintarProductos(); },
    leer() {
      const a = aceitePorId(q('aceiteId').value);
      const r = { aceiteId: a ? a.id : '', aceiteMarca: marcaActual(), aceiteLinea: a ? a.linea : '', aceiteViscosidad: a ? a.viscosidad : q('viscosidad').value.trim().toUpperCase(), aceiteTipo: a ? a.tipo : q('aceiteTipo').value };
      r.aceite = resumenAceite(r);
      return r;
    },
  };
}

// ===================== CATÁLOGO DE ACEITES =====================
function renderCatalogo() {
  const lista = [...db.aceites].sort((a, b) => (a.marca + a.linea + a.viscosidad).localeCompare(b.marca + b.linea + b.viscosidad));
  $('#catalogo-aceites').innerHTML = lista.map((a) => `
    <div class="producto" data-aid="${a.id}">
      ${srcFoto(a) ? `<img src="${esc(srcFoto(a))}" alt="" loading="lazy" decoding="async">` : '<div class="sin-foto"><svg class="ico" width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h3l2-3h6l2 3h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13" r="4"/></svg><br>Agregar foto</div>'}
      <strong>${esc(a.marca)} ${esc(a.linea)}</strong>
      <small>${esc(a.viscosidad)} · ${esc(a.tipo)}</small>
    </div>`).join('') || '<p class="vacio">El catálogo está vacío.</p>';
}

function redimensionarImagen(file, max = 500) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      res(c.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = () => rej(new Error('No se pudo leer la imagen'));
    img.src = URL.createObjectURL(file);
  });
}

function formAceite(a = null) {
  const nuevo = !a;
  let foto = a?.foto || (a && fotoPredeterminada(a)) || '';
  abrirModal(`
    <h3>${nuevo ? 'Agregar aceite al catálogo' : 'Editar aceite'}</h3>
    <form id="form-aceite">
      <div class="aceite-editor">
        <div class="foto-box" id="foto-box">
          <div id="foto-preview"></div>
          <button type="button" class="btn small primary u-jc-center" id="foto-buscar"><svg class="ico" width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg> Buscar en Google</button>
          <label class="btn small ghost u-jc-center">Elegir archivo
            <input id="foto-input" type="file" accept="image/*" hidden>
          </label>
          <button type="button" class="btn tiny ghost" id="foto-quitar">Quitar foto</button>
        </div>
        <div class="grid u-flex1">
          <label>Marca *<input name="marca" required list="lista-marcas-aceite" value="${esc(a?.marca || MARCAS_ACEITE[0])}"></label>
          <label>Línea / producto *<input name="linea" required placeholder="Ej: 8100 X-clean" value="${esc(a?.linea || '')}"></label>
          <label>Viscosidad *<input name="viscosidad" required class="upper" list="lista-viscosidades" value="${esc(a?.viscosidad || '')}"></label>
          <label>Tipo *<select name="tipo" required>${TIPOS_ACEITE.map((t) => `<option ${t === a?.tipo ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
        </div>
      </div>
      <p class="hint pasos-foto"><strong>Para agregar la foto:</strong> 1) pulsa <em>Buscar en Google</em>, 2) en la imagen que te guste haz clic derecho → <em>Copiar imagen</em>, 3) vuelve aquí y pulsa <strong>Ctrl + V</strong>. También puedes arrastrar la imagen a esta ventana.</p>
      <div class="actions u-mt12">
        ${nuevo ? '' : '<button type="button" class="btn danger u-mr-auto" id="borrar-aceite">Eliminar</button>'}
        <button type="button" class="btn ghost" data-act="cerrar">Cancelar</button>
        <button class="btn primary">Guardar</button>
      </div>
    </form>`);
  const pintar = () => {
    $('#foto-preview').innerHTML = foto ? `<img src="${esc(foto)}" alt="">` : '<div class="sin-foto">Sin foto</div>';
    $('#foto-quitar').hidden = !foto;
  };
  pintar();
  const usarArchivo = async (f) => {
    if (!f || !f.type.startsWith('image/')) return false;
    try { foto = await redimensionarImagen(f); pintar(); toast('Foto agregada'); } catch (err) { alert(err.message); }
    return true;
  };
  $('#foto-input').onchange = (e) => usarArchivo(e.target.files[0]);
  $('#foto-buscar').onclick = () => {
    const fa = $('#form-aceite');
    const q = [fa.marca.value, fa.linea.value, fa.viscosidad.value].map((x) => x.trim()).filter(Boolean).join(' ');
    if (!q) { alert('Escribe primero la marca y la línea del aceite.'); return; }
    window.open('https://www.google.com/search?tbm=isch&q=' + encodeURIComponent(q + ' aceite 1L'), '_blank', 'noopener');
  };
  // Pegar (Ctrl+V) o arrastrar una imagen mientras la ventana está abierta.
  const alPegar = async (e) => {
    if (!$('#form-aceite')) { document.removeEventListener('paste', alPegar); return; }
    const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
    if (item) { e.preventDefault(); usarArchivo(item.getAsFile()); }
  };
  document.addEventListener('paste', alPegar);
  $('#modal').addEventListener('close', () => document.removeEventListener('paste', alPegar), { once: true });
  const zona = $('#modal-body');
  zona.ondragover = (e) => { e.preventDefault(); $('#foto-box').classList.add('soltar'); };
  zona.ondragleave = () => $('#foto-box').classList.remove('soltar');
  zona.ondrop = async (e) => {
    e.preventDefault(); $('#foto-box').classList.remove('soltar');
    if (await usarArchivo(e.dataTransfer.files[0])) return;
    alert('No se pudo usar esa imagen arrastrada. Prueba con clic derecho → "Copiar imagen" y luego Ctrl + V.');
  };
  $('#foto-quitar').onclick = () => { foto = ''; pintar(); };
  $('#form-aceite').onsubmit = async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target).entries());
    const datos = { marca: d.marca.trim(), linea: d.linea.trim(), viscosidad: d.viscosidad.trim().toUpperCase(), tipo: d.tipo, foto };
    if (nuevo) db.aceites.push({ id: uid(), ...datos }); else Object.assign(a, datos);
    await guardar(); cerrarModal(); toast('Catálogo actualizado');
  };
  const b = $('#borrar-aceite');
  if (b) b.onclick = async () => {
    if (!await confirmar(`¿Eliminar ${a.marca} ${a.linea} ${a.viscosidad} del catálogo? Los registros ya guardados conservan su información.`)) return;
    db.aceites = db.aceites.filter((x) => x.id !== a.id);
    await guardar(); cerrarModal();
  };
}

// ===================== NUEVO REGISTRO =====================
let aceiteNuevo = null; // campos de aceite del formulario principal
let sel = { clienteId: null, vehiculoId: null };
const form = () => $('#form-nuevo');

function limpiarFormulario() {
  sel = { clienteId: null, vehiculoId: null };
  form().reset();
  form().fecha.value = hoyISO();
  aceiteNuevo.set(null);
  modoClienteSv('buscar');
  svDirty = false;
  $('#buscar-nuevo').value = '';
  $('#resultados-nuevo').innerHTML = '';
}

// conservar = true: no borra lo ya escrito del cambio de aceite (cliente recién registrado)
function seleccionarVehiculo(vid, conservar = false) {
  const v = vehiculo(vid); const c = cliente(v.clienteId);
  sel = { clienteId: c.id, vehiculoId: v.id };
  const f = form();
  f.nombre.value = c.nombre; f.telefono.value = c.telefono;
  f.marca.value = v.marca; f.modelo.value = v.modelo; f.placa.value = v.placa;
  f.anio.value = v.anio || ''; f.color.value = v.color || '';
  const u = ultimoServicio(v.id);
  if (!conservar) {
    f.fecha.value = hoyISO();
    f.km.value = ''; f.proximoKm.value = ''; f.revisiones.value = '';
    aceiteNuevo.set(u); f.filtro.value = u?.filtro || ''; f.sku.value = u?.sku || '';
  }
  modoClienteSv('seleccionado');
  $('#seleccion-actual').innerHTML = `<div><strong>${esc(c.nombre)}</strong> · ${esc(c.telefono)}<br>${esc(etiquetaVehiculo(v))} · <strong>${esc(v.placa)}</strong><br><small>` +
    (u ? `Último cambio: ${fmtFecha(u.fecha)} a ${fmtKm(u.km)} · Próximo: ${fmtKm(u.proximoKm)} · ${esc(resumenAceite(u))}` : 'Sin cambios anteriores') + `</small></div>
    <div class="rv-sel-botones"><button type="button" class="btn small ghost" data-sv="otro-vehiculo">+ Otro vehículo de este cliente</button>
    <button type="button" class="btn small ghost" data-sv="cambiar">Cambiar</button></div>`;
  $('#seleccion-actual').classList.add('rv-sel-cliente');
  $('#resultados-nuevo').innerHTML = '';
  $('#buscar-nuevo').value = '';
  f.km.focus();
}

// Quita el cliente/vehículo elegido sin borrar los datos del cambio de aceite
function limpiarClienteSv() {
  sel = { clienteId: null, vehiculoId: null };
  const f = form();
  ['nombre', 'telefono', 'marca', 'modelo', 'placa', 'anio', 'color'].forEach((n) => (f[n].value = ''));
  $('#buscar-nuevo').value = ''; $('#resultados-nuevo').innerHTML = '';
  modoClienteSv('buscar');
}

function otroVehiculo() {
  const f = form();
  sel.vehiculoId = null;
  ['marca', 'modelo', 'placa', 'anio', 'color', 'km', 'proximoKm', 'filtro', 'sku', 'revisiones'].forEach((n) => (f[n].value = ''));
  aceiteNuevo.set(null);
  modoClienteSv('otro');
  $('#seleccion-actual').innerHTML = `<div><strong>${esc(f.nombre.value)}</strong> · ${esc(f.telefono.value)}<br><span class="hint">Nuevo vehículo para este cliente:</span></div><button type="button" class="btn small ghost" data-sv="cambiar">Cancelar</button>`;
  svDirty = true;
  f.marca.focus();
}

function renderResultadosNuevo() {
  const q = $('#buscar-nuevo').value;
  const lista = buscarVehiculos(q).slice(0, 8);
  const cont = $('#resultados-nuevo');
  if (!q.trim()) { cont.innerHTML = ''; return; }
  if (!lista.length) { cont.innerHTML = '<p class="hint">No se encontró. Pulsa «+ Crear nuevo cliente» para registrarlo.</p>'; return; }
  cont.innerHTML = lista.map((v) => {
    const c = cliente(v.clienteId); const u = ultimoServicio(v.id);
    return `<div class="resultado" data-vid="${v.id}">
      <div><strong>${esc(c.nombre)}</strong> <small>${esc(c.telefono)}</small><br>${esc(etiquetaVehiculo(v))}</div>
      <div class="u-tr"><strong>${esc(v.placa)}</strong><br><small>${u ? 'Último: ' + fmtFecha(u.fecha) : 'Sin servicios'}</small></div>
    </div>`;
  }).join('');
}

async function guardarNuevo(e) {
  e.preventDefault();
  const f = form();
  const d = Object.fromEntries(new FormData(f).entries());
  for (const k of Object.keys(d)) d[k] = d[k].trim();
  d.placa = d.placa.toUpperCase().replace(/\s+/g, '');
  d.sku = d.sku.toUpperCase();
  // Validación manual (el formulario tiene partes ocultas)
  if (!sel.vehiculoId && $('#sv-datos-cliente').hidden) {
    // Si escribió un cliente nuevo pero no pulsó "Registrar", se registra ahora
    const box = $('#sv-crear .crear-cliente-box');
    if (!bloqueClienteConDatos(box)) { alert('Busca un cliente registrado o pulsa «+ Crear nuevo cliente».'); return; }
    const r = await registrarClienteDeBloque(box); if (!r?.vid) return;
    seleccionarVehiculo(r.vid, true);
    Object.assign(d, { nombre: form().nombre.value, telefono: form().telefono.value, marca: form().marca.value, modelo: form().modelo.value, placa: form().placa.value, anio: form().anio.value, color: form().color.value });
  }
  const faltan = [['nombre', 'nombre'], ['telefono', 'teléfono'], ['marca', 'marca'], ['modelo', 'modelo'], ['placa', 'placa'], ['fecha', 'fecha'], ['km', 'KM actual'], ['proximoKm', 'próximo KM']].filter(([k]) => !d[k]).map(([, t]) => t);
  if (faltan.length) { alert('Falta completar: ' + faltan.join(', ') + '.'); return; }
  const ac = aceiteNuevo.leer();
  if (!ac.aceiteMarca || !ac.aceiteViscosidad || !ac.aceiteTipo) { alert('Completa el aceite: elige un producto del catálogo o escribe marca, viscosidad y tipo.'); return; }

  if (soloDigitos(d.telefono).length < 10) { alert('Revisa el teléfono: debe tener al menos 10 dígitos (ej. 0414-1234567).'); return; }
  d.km = parseKm(d.km); d.proximoKm = parseKm(d.proximoKm);
  if (!Number.isFinite(d.km) || !Number.isFinite(d.proximoKm)) { alert('Revisa el KM actual y el próximo KM.'); return; }
  if (d.proximoKm <= d.km) { if (!await confirmar('El próximo KM es menor o igual al KM actual. ¿Guardar de todas formas?')) return; }

  // Si se escribió a mano una placa que ya existe, usar ese vehículo.
  if (!sel.vehiculoId) {
    const existente = db.vehiculos.find((v) => v.placa === d.placa);
    if (existente) {
      const c = cliente(existente.clienteId);
      if (!await confirmar(`La placa ${d.placa} ya está registrada (${existente.marca} ${existente.modelo} de ${c.nombre}).\n¿Agregar este cambio de aceite a ese vehículo?`)) return;
      sel.vehiculoId = existente.id; sel.clienteId = existente.clienteId;
    }
  }
  // Si es cliente nuevo pero el teléfono ya existe, reutilizarlo.
  if (!sel.clienteId) {
    const tel = telWhatsApp(d.telefono);
    const existente = db.clientes.find((c) => telWhatsApp(c.telefono) === tel);
    if (existente && await confirmar(`Ya existe un cliente con ese teléfono: ${existente.nombre}.\n¿Asignarle este vehículo?`)) sel.clienteId = existente.id;
  }

  const ahora = new Date().toISOString();
  let c = sel.clienteId && cliente(sel.clienteId);
  if (c) { c.nombre = d.nombre; c.telefono = d.telefono; }
  else { c = { id: uid(), nombre: d.nombre, telefono: d.telefono, creado: ahora }; db.clientes.push(c); }

  let v = sel.vehiculoId && vehiculo(sel.vehiculoId);
  const datosV = { clienteId: c.id, marca: d.marca, modelo: d.modelo, placa: d.placa, anio: d.anio, color: d.color };
  if (v) Object.assign(v, datosV);
  else { v = { id: uid(), ...datosV, creado: ahora }; db.vehiculos.push(v); }

  db.servicios.push({
    id: uid(), vehiculoId: v.id, tipo: 'aceite', fecha: d.fecha,
    km: d.km, proximoKm: d.proximoKm,
    ...aceiteNuevo.leer(), filtro: d.filtro, sku: d.sku, revisiones: d.revisiones,
    recordatorioEnviado: null, creado: ahora,
  });

  await guardar();
  toast(`Registro guardado: ${c.nombre} · ${v.placa}`);
  limpiarFormulario();
  irSubtabSv('historial');
}

function renderListas() {
  const uniq = (arr) => [...new Set(arr.filter(Boolean))].sort();
  const fill = (id, vals) => ($(id).innerHTML = vals.map((x) => `<option value="${esc(x)}">`).join(''));
  fill('#lista-marcas', uniq(db.vehiculos.map((v) => v.marca)));
  fill('#lista-viscosidades', uniq([...VISCOSIDADES, ...db.aceites.map((a) => a.viscosidad), ...db.servicios.map((s) => s.aceiteViscosidad)]));
  fill('#lista-marcas-aceite', uniq([...MARCAS_ACEITE, ...db.aceites.map((a) => a.marca), ...db.servicios.map((s) => s.aceiteMarca)]));
  fill('#lista-filtros', uniq(db.servicios.map((s) => s.filtro)));
  fill('#lista-skus', uniq(db.servicios.map((s) => s.sku)));
}

// ===================== REGISTROS =====================
function renderRegistros() {
  const q = $('#buscar-registros').value;
  const filtro = $('#filtro-estado').value;
  let lista = q.trim() ? buscarVehiculos(q) : [...db.vehiculos];
  // Solo vehículos con al menos un cambio de aceite (los creados desde revisiones,
  // diagnósticos, presupuestos o reparaciones se ven en sus propias pestañas)
  const filas = lista.map((v) => ({ v, c: cliente(v.clienteId), u: ultimoServicio(v.id), e: estadoVehiculo(v.id) }))
    .filter((x) => x.u && x.c)
    .filter((x) => !filtro || x.e.clave === filtro)
    .sort((a, b) => (b.u?.fecha || '').localeCompare(a.u?.fecha || ''));
  $('#tabla-registros').innerHTML = filas.map(({ v, c, u, e }) => `
    <tr data-vid="${v.id}">
      <td><strong>${esc(c.nombre)}</strong></td>
      <td>${esc(c.telefono)}</td>
      <td>${esc(v.marca)} ${esc(v.modelo)}</td>
      <td>${esc(v.placa)}</td>
      <td>${fmtFecha(u?.fecha)}</td>
      <td>${fmtKm(u?.km)}</td>
      <td>${fmtKm(u?.proximoKm)}</td>
      <td><div class="celda-aceite">${fotoAceiteHTML(u, 'aceite-mini')}<span>${esc(u ? [u.aceiteLinea || u.aceiteMarca, u.aceiteViscosidad].filter(Boolean).join(' ') || u.aceite : '—')}</span></div></td>
      <td><span class="estado ${e.clave}">${esc(e.texto)}</span></td>
      <td class="acciones-fila">
        <button class="btn tiny ghost" data-act="ver" data-vid="${v.id}" title="Ver y modificar"><svg class="ico" width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg></button>
        <button class="btn tiny ghost" data-act="pdf-servicios" data-vid="${v.id}" title="PDF del historial">PDF</button>
        <button class="btn tiny wa" data-act="mensaje" data-vid="${v.id}">Mensaje</button>
      </td>
    </tr>`).join('');
  $('#vacio-registros').hidden = filas.length > 0;
  $('#vacio-registros').textContent = db.servicios.length ? 'Ningún registro coincide con la búsqueda.' : 'Aún no hay cambios de aceite registrados.';
}

function abrirModal(html) { $('#modal-body').innerHTML = html; const m = $('#modal'); if (!m.open) m.showModal(); }
function cerrarModal() { $('#modal').close(); }

function verDetalle(vid) {
  const v = vehiculo(vid); const c = cliente(v.clienteId); const e = estadoVehiculo(vid);
  const otros = db.vehiculos.filter((x) => x.clienteId === c.id && x.id !== v.id);
  const hist = serviciosDe(vid);
  abrirModal(`
    <div class="form-head"><h3>${esc(c.nombre)}</h3><button class="btn small ghost" data-act="cerrar">Cerrar</button></div>
    <div class="detalle-grid">
      <div><small>Teléfono</small>${esc(c.telefono)}</div>
      <div><small>Vehículo</small>${esc(v.marca)} ${esc(v.modelo)}</div>
      <div><small>Placa</small>${esc(v.placa)}</div>
      <div><small>Año</small>${esc(v.anio || '—')}</div>
      <div><small>Color</small>${esc(v.color || '—')}</div>
      <div><small>Estado</small><span class="estado ${e.clave}">${esc(e.texto)}</span>${e.vence ? ' <small>recordar el ' + fmtFecha(e.vence) + '</small>' : ''}</div>
    </div>
    ${otros.length ? `<p class="hint">Otros vehículos: ${otros.map((o) => `<a href="#" data-act="ver" data-vid="${o.id}">${esc(o.marca)} ${esc(o.modelo)} (${esc(o.placa)})</a>`).join(', ')}</p>` : ''}
    <div class="actions u-jc-start u-mb12">
      <button class="btn small primary" data-act="nuevo-cambio" data-vid="${v.id}">+ Nuevo cambio de aceite</button>
      <button class="btn small ghost" data-act="agendar" data-vid="${v.id}">Agendar cita</button>
      <button class="btn small wa" data-act="mensaje" data-vid="${v.id}">Enviar mensaje</button>
      <button class="btn small ghost" data-act="pdf-servicios" data-vid="${v.id}">⬇ PDF</button>
      <button class="btn small ghost" data-act="editar-cv" data-vid="${v.id}">Editar cliente / vehículo</button>
      <button class="btn small ghost solo-admin" data-act="enlace" data-vid="${v.id}">${v.token ? 'Enlace / QR del cliente' : 'Crear enlace / QR del cliente'}</button>
    </div>
    <div class="historial">
      <h4>Historial de cambios de aceite (${hist.length})</h4>
      ${hist.map((s) => `
        <div class="servicio">
          <div class="top"><strong>${fmtFecha(s.fecha)} · ${fmtKm(s.km)}</strong>
            <span><button class="btn tiny ghost" data-act="editar-s" data-sid="${s.id}">Editar</button>
            <button class="btn tiny danger" data-act="borrar-s" data-sid="${s.id}">Borrar</button></span></div>
          <div class="servicio-aceite">${fotoAceiteHTML(s)}<div>
          Próximo: ${fmtKm(s.proximoKm)} · Aceite: <strong>${esc(resumenAceite(s))}</strong>${s.filtro || s.sku ? ` · Filtro: ${esc(s.filtro)} ${s.sku ? '(SKU ' + esc(s.sku) + ')' : ''}` : ''}${s.origenDoc ? ` · Desde ${esc(s.origenDoc)}` : ''}
          ${s.revisiones ? `<br><small>Revisiones: ${esc(s.revisiones)}</small>` : ''}
          ${s.recordatorioEnviado ? `<br><small>Recordatorio enviado el ${fmtFecha(s.recordatorioEnviado)}</small>` : ''}
          </div></div>
        </div>`).join('') || '<p class="hint">Sin servicios.</p>'}
    </div>
    ${(() => {
      // Solo los mensajes relacionados con cambios de aceite (esta pestaña es exclusiva de servicios)
      const msgs = (db.mensajes || []).filter((m) => m.vehiculoId === v.id && ['recordatorio', 'libre', 'prueba'].includes(m.tipo)).sort((a, b) => b.creado.localeCompare(a.creado));
      return msgs.length ? `<div class="historial"><h4>Mensajes enviados (${msgs.length})</h4>${msgs.slice(0, 10).map((m) => `
        <div class="servicio"><strong>${fmtFecha(m.fecha)} · ${esc(PLANTILLAS[m.tipo]?.nombre || ({ presupuesto: 'Presupuesto', cita: 'Recordatorio de cita', revision: 'Diagnóstico de revisión' }[m.tipo] || m.tipo))}</strong><br><small>${esc(m.texto)}</small></div>`).join('')}</div>` : '';
    })()}
    <div class="actions u-jc-start u-bt u-pt12">
      <button class="btn tiny danger" data-act="borrar-v" data-vid="${v.id}">Eliminar vehículo y su historial</button>
    </div>`);
}

// PDF con el historial de cambios de aceite de un vehículo
function pdfServicios(vid) {
  const v = vehiculo(vid); if (!v) return;
  const c = cliente(v.clienteId) || {};
  const hist = serviciosDe(vid);
  const html = `<div class="doc doc-print">
    <div class="doc-head">
      <img class="doc-logo" src="img/logo.png" alt="Jacks">
      <div class="doc-empresa"><div class="doc-nombre">${EMPRESA.nombre}</div><div>${EMPRESA.direccion}</div><div>Telf: ${EMPRESA.telefono}</div><div>R.I.F: ${EMPRESA.rif}</div></div>
    </div>
    <div class="doc-numero">HISTORIAL DE CAMBIOS DE ACEITE</div>
    <div class="doc-box">
      <div class="doc-fila2"><div>CLIENTE: ${esc(c.nombre)}</div><div class="r">FECHA: ${fmtFecha(hoyISO())}</div></div>
      <div class="doc-fila2"><div>TELÉFONO: ${esc(c.telefono)}</div><div class="r">VEHÍCULO: ${esc(v.marca)} ${esc(v.modelo)} · ${esc(v.placa)}</div></div>
    </div>
    <table class="doc-items">
      <thead><tr><th>FECHA</th><th>KM</th><th>PRÓXIMO KM</th><th>ACEITE</th><th>FILTRO</th></tr></thead>
      <tbody>${hist.map((s) => `<tr><td>${fmtFecha(s.fecha)}</td><td>${fmtKm(s.km)}</td><td>${fmtKm(s.proximoKm)}</td>
        <td>${esc(resumenAceite(s))}</td><td>${esc([s.filtro, s.sku && 'SKU ' + s.sku].filter(Boolean).join(' · '))}</td></tr>
        ${s.revisiones ? `<tr><td></td><td colspan="4"><small>Revisiones: ${esc(s.revisiones)}</small></td></tr>` : ''}`).join('')}</tbody>
    </table>
  </div>`;
  imprimirDocumento(html, `Servicios ${v.placa} - ${c.nombre || ''}`);
}

function editarClienteVehiculo(vid) {
  const v = vehiculo(vid); const c = cliente(v.clienteId);
  abrirModal(`
    <h3>Editar cliente y vehículo</h3>
    <form id="form-editar-cv">
      <fieldset><legend>Cliente</legend><div class="grid">
        <label>Nombre<input name="nombre" required value="${esc(c.nombre)}"></label>
        <label>Teléfono<input name="telefono" required value="${esc(c.telefono)}"></label>
      </div></fieldset>
      <fieldset><legend>Vehículo</legend><div class="grid">
        <label>Marca<input name="marca" required value="${esc(v.marca)}"></label>
        <label>Modelo<input name="modelo" required value="${esc(v.modelo)}"></label>
        <label>Placa<input name="placa" required class="upper" value="${esc(v.placa)}"></label>
        <label>Año<input name="anio" value="${esc(v.anio || '')}"></label>
        <label>Color<input name="color" value="${esc(v.color || '')}"></label>
      </div></fieldset>
      <div class="actions"><button type="button" class="btn ghost" data-act="ver" data-vid="${v.id}">Cancelar</button><button class="btn primary">Guardar</button></div>
    </form>`);
  $('#form-editar-cv').onsubmit = async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target).entries());
    const placa = d.placa.trim().toUpperCase().replace(/\s+/g, '');
    if (db.vehiculos.some((x) => x.placa === placa && x.id !== v.id)) { alert('Esa placa ya pertenece a otro vehículo.'); return; }
    Object.assign(c, { nombre: d.nombre.trim(), telefono: d.telefono.trim() });
    Object.assign(v, { marca: d.marca.trim(), modelo: d.modelo.trim(), placa, anio: d.anio.trim(), color: d.color.trim() });
    await guardar(); toast('Datos actualizados'); verDetalle(v.id);
  };
}

function editarServicio(sid) {
  const s = db.servicios.find((x) => x.id === sid);
  abrirModal(`
    <h3>Editar cambio de aceite</h3>
    <form id="form-editar-s"><div class="grid">
      <label>Fecha<input name="fecha" type="date" required value="${s.fecha}"></label>
      <label>KM<input name="km" class="km" inputmode="numeric" required value="${fmtNum(s.km)}"></label>
      <label>Próximo KM<input name="proximoKm" class="km" inputmode="numeric" required value="${fmtNum(s.proximoKm)}"></label>
      <label>Filtro<input name="filtro" list="lista-filtros" value="${esc(s.filtro)}"></label>
      <label>SKU del filtro<input name="sku" class="upper" value="${esc(s.sku)}"></label>
    </div>
    <h4 class="subtitulo">Aceite</h4>
    ${s.aceite && !s.aceiteMarca ? `<p class="hint">Dato anterior: ${esc(s.aceite)}</p>` : ''}
    <div id="aceite-editar"></div>
    <label class="full">Revisiones adicionales<textarea name="revisiones" rows="3">${esc(s.revisiones)}</textarea></label>
    <div class="actions u-mt12"><button type="button" class="btn ghost" data-act="ver" data-vid="${s.vehiculoId}">Cancelar</button><button class="btn primary">Guardar</button></div>
    </form>`);
  const aceiteEd = prepararAceite($('#aceite-editar'));
  aceiteEd.set(s);
  $('#form-editar-s').onsubmit = async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target).entries());
    const km = parseKm(d.km), proximoKm = parseKm(d.proximoKm);
    if (!Number.isFinite(km) || !Number.isFinite(proximoKm)) { alert('Revisa el KM y el próximo KM.'); return; }
    Object.assign(s, { fecha: d.fecha, km, proximoKm, ...aceiteEd.leer(), filtro: d.filtro.trim(), sku: d.sku.trim().toUpperCase(), revisiones: d.revisiones.trim() });
    await guardar(); toast('Servicio actualizado'); verDetalle(s.vehiculoId);
  };
}

// ===================== CAMBIO DE ACEITE DESDE PRESUPUESTOS, REPARACIONES Y NOTAS =====================
// Si un documento incluye un cambio de aceite, al guardarlo se registra el servicio en la
// pestaña Servicios (pidiendo el KM, obligatorio). Presupuesto, reparación y nota de entrega
// de un mismo trabajo comparten un solo servicio: no se registra dos veces.
const RE_CAMBIO_ACEITE = /cambio\s+de\s+aceite|aceite\s+(de\s+)?motor|servicio\s+de\s+aceite/i;
// Aceites que NO son de motor (no generan servicio aunque vayan en litros)
const RE_OTRO_ACEITE = /caja|diferencial|transmisi|hidr[aá]ul|\batf\b|direcci|freno|refrigerante|2\s*t\b|dos\s+tiempos|transfer/i;
const compacto = (s) => norm(s).replace(/[^a-z0-9+]/g, '');
// Aceite del catálogo que aparece en la descripción de una línea (marca + línea + viscosidad,
// o al menos marca + viscosidad). Devuelve el aceite o null.
function aceiteDeLinea(desc) {
  const d = String(desc || '');
  if (!d.trim() || RE_OTRO_ACEITE.test(d)) return null;
  const t = compacto(d);
  const tiene = (x) => x && t.includes(compacto(x));
  return db.aceites.find((a) => tiene(a.marca) && tiene(a.linea) && tiene(a.viscosidad))
    || db.aceites.find((a) => tiene(a.marca) && tiene(a.viscosidad)) || null;
}
const esLitros = (u) => /^l(ts?|itros?)?\.?$/i.test(String(u || '').trim());
// Una línea es de cambio de aceite si lo dice, si es un aceite del catálogo, o si son litros de aceite de motor
const esLineaAceite = (it) => {
  const d = it?.desc || '';
  if (RE_OTRO_ACEITE.test(d)) return false;
  return RE_CAMBIO_ACEITE.test(d) || !!aceiteDeLinea(d) || (esLitros(it?.unidad) && /\baceite\b/i.test(d));
};
const tieneCambioAceite = (items) => (items || []).some(esLineaAceite);
const textoLineaAceite = (a) => `Aceite ${a.marca} ${a.linea} ${a.viscosidad}${a.tipo ? ' ' + a.tipo : ''}`.replace(/\s+/g, ' ').trim();

// Selector del catálogo de aceites para agregar una línea al presupuesto o reparación.
// Devuelve el aceite elegido o null.
function elegirAceiteCatalogo({ mini = false } = {}) {
  let dlg = document.getElementById('modal-elegir-aceite');
  if (!dlg) { dlg = document.createElement('dialog'); dlg.id = 'modal-elegir-aceite'; document.body.appendChild(dlg); }
  dlg.classList.toggle('elegir-mini', mini);
  const lista = [...db.aceites].sort((a, b) => `${a.marca} ${a.linea} ${a.viscosidad}`.localeCompare(`${b.marca} ${b.linea} ${b.viscosidad}`));
  dlg.innerHTML = `<div class="elegir-aceite">
    ${mini
      ? `<div class="elegir-mini-cab"><h3>Buscar en el catálogo</h3><button type="button" class="btn tiny ghost" data-ea="cancelar" aria-label="Cerrar">✕</button></div>`
      : `<h3>Agregar aceite de motor</h3>
    <p class="hint">Elige el aceite. Se agrega como una línea en litros: escribe luego cuántos litros lleva.</p>`}
    <input type="search" class="buscar-aceite" placeholder="Buscar marca, línea o viscosidad…" aria-label="Buscar aceite">
    <div class="lista-aceites" role="listbox" aria-label="Aceites del catálogo">
      ${lista.map((a) => `<button type="button" class="opcion-aceite" data-aid="${a.id}" data-buscar="${esc(compacto(`${a.marca} ${a.linea} ${a.viscosidad} ${a.tipo}`))}">
        ${srcFoto(a) ? `<img src="${esc(srcFoto(a))}" alt="" loading="lazy">` : '<span class="sin-foto">—</span>'}
        <span><strong>${esc(a.marca)} ${esc(a.linea)} ${esc(a.viscosidad)}</strong><small>${esc(a.tipo || '')}</small></span>
      </button>`).join('') || '<p class="vacio">El catálogo de aceites está vacío. Agrégalos en Configuración → Catálogo de aceites.</p>'}
    </div>
    ${mini ? '' : '<div class="actions u-mt12"><button type="button" class="btn ghost" data-ea="cancelar">Cancelar</button></div>'}
  </div>`;
  dlg.showModal();
  const buscar = dlg.querySelector('.buscar-aceite');
  buscar.focus();
  buscar.oninput = () => {
    // Ignora mayúsculas, espacios y guiones: "5w30" encuentra "5W-30", "xclean" encuentra "X-clean"
    const palabras = norm(buscar.value).split(/\s+/).map(compacto).filter(Boolean);
    dlg.querySelectorAll('.opcion-aceite').forEach((b) => (b.hidden = palabras.length > 0 && !palabras.every((w) => b.dataset.buscar.includes(w))));
  };
  return new Promise((resolve) => {
    const fin = (a) => { dlg.close(); resolve(a || null); };
    dlg.oncancel = (e) => { e.preventDefault(); fin(null); };
    dlg.querySelector('[data-ea="cancelar"]').onclick = () => fin(null);
    // En la ventana pequeña, tocar fuera de ella también la cierra (por si se abrió por error)
    dlg.onclick = (e) => { if (mini && e.target === dlg) fin(null); };
    dlg.querySelectorAll('.opcion-aceite').forEach((b) => (b.onclick = () => fin(db.aceites.find((a) => a.id === b.dataset.aid))));
  });
}

// ---------- Lupa en cada línea: elegir del catálogo y llenar esa misma línea ----------
// Por ahora busca en el catálogo de aceites; más adelante buscará en el inventario.
// Sirve en notas de entrega, presupuestos y reparaciones: llena la descripción de la línea,
// pone la unidad en litros y avisa al editor (eventos input/change) para que la tome.
const LUPA_LINEA = '<button type="button" class="btn-lupa" data-lupa title="Buscar en el catálogo" aria-label="Buscar en el catálogo"><svg class="ico" width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg></button>';
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-lupa]'); if (!b) return;
  e.preventDefault();
  const fila = b.closest('tr'); if (!fila) return;
  const a = await elegirAceiteCatalogo({ mini: true }); if (!a) return;
  const desc = fila.querySelector('textarea'); const unidad = fila.querySelector('select'); const cant = fila.querySelector('input[inputmode="decimal"]');
  const estabaVacia = !String(desc?.value || '').trim();
  if (desc) { desc.value = textoLineaAceite(a); desc.dispatchEvent(new Event('input', { bubbles: true })); }
  if (unidad && [...unidad.options].some((o) => o.value === 'Lts.' || o.textContent === 'Lts.')) { unidad.value = 'Lts.'; unidad.dispatchEvent(new Event('change', { bubbles: true })); }
  if (cant && estabaVacia) { cant.value = ''; cant.dispatchEvent(new Event('input', { bubbles: true })); }
  (cant || desc)?.focus();
  toast('Escribe cuántos litros lleva');
});

// "No registrar" (aceite vendido para llevar): se marca el documento y no se vuelve a pedir
// para ese trabajo (ni en su reparación ni en su nota de entrega).
const docsTodos = () => [...(db.presupuestos || []), ...(db.reparaciones || []), ...(db.notas || [])];
function marcarSinServicioAceite(docId) {
  docsTodos().filter((d) => d.id === docId).forEach((d) => (d.sinServicioAceite = true));
  [typeof presEdit !== 'undefined' ? presEdit : null, typeof repEdit !== 'undefined' ? repEdit : null, typeof notaEdit !== 'undefined' ? notaEdit : null]
    .forEach((e) => { if (e && e.id === docId) e.sinServicioAceite = true; });
}

// Ids de todos los documentos enlazados entre sí (presupuesto ↔ reparación ↔ notas de entrega)
function idsDocsRelacionados(docId) {
  const ids = new Set([docId].filter(Boolean));
  for (let vuelta = 0; vuelta < 4; vuelta++) {
    const antes = ids.size;
    const unir = (...xs) => { if (xs.some((x) => x && ids.has(x))) xs.forEach((x) => x && ids.add(x)); };
    (db.presupuestos || []).forEach((p) => unir(p.id, p.reparacionId));
    (db.reparaciones || []).forEach((r) => unir(r.id, r.presupuestoId, r.reemplazaA));
    (db.notas || []).forEach((n) => unir(n.id, n.origen?.id, n.origen?.reparacionId));
    if (ids.size === antes) break;
  }
  return ids;
}
const servicioDeDocs = (ids) => db.servicios.find((s) => (s.docIds || []).some((x) => ids.has(x)));

// Llamar después de guardar el documento. Devuelve una promesa que termina cuando el
// servicio quedó registrado o el usuario eligió "Ahora no" (se volverá a pedir al guardar).
async function asegurarCambioAceite({ docId, items, vehiculoId, etiqueta, fecha }) {
  if (soloLectura() || !tieneCambioAceite(items)) return;
  const ids = idsDocsRelacionados(docId);
  if (docsTodos().some((d) => ids.has(d.id) && d.sinServicioAceite)) return; // vendido para llevar
  const existente = servicioDeDocs(ids);
  if (existente) {
    if (!existente.docIds.includes(docId)) { existente.docIds.push(docId); await guardar(); }
    return;
  }
  const v = vehiculoId && vehiculo(vehiculoId);
  if (!v) {
    // Se avisa una vez por documento en cada sesión (no en cada guardado)
    if (asegurarCambioAceite.avisados.has(docId)) return;
    asegurarCambioAceite.avisados.add(docId);
    await avisar(`El ${etiqueta} incluye un cambio de aceite, pero no está asociado a un vehículo registrado. Asócialo a un vehículo registrado para que el servicio se registre solo en la pestaña Servicios.`, { titulo: 'Cambio de aceite sin registrar' });
    return;
  }
  // ¿Ya se registró a mano (pestaña Servicios) el cambio de aceite de este trabajo? Se busca un
  // servicio del mismo vehículo, sin documento asociado, desde 3 días antes del documento más
  // antiguo del trabajo. Si existe, se vincula y no se pregunta de nuevo (así no se duplica).
  const fechasTrabajo = docsTodos().filter((d) => ids.has(d.id)).map((d) => d.fecha).concat(fecha || hoyISO()).filter(Boolean).sort();
  const desde = sumarDias(fechasTrabajo[0] || hoyISO(), -3);
  const previo = serviciosDe(v.id).find((s) => !(s.docIds || []).length && s.fecha >= desde);
  if (previo) {
    previo.docIds = [...ids];
    previo.origenDoc = previo.origenDoc || etiqueta.slice(0, 80);
    await guardar();
    toast(`Vinculado al cambio de aceite ya registrado el ${fmtFecha(previo.fecha)} a ${fmtKm(previo.km)}`);
    return;
  }
  // Datos del aceite que se puedan deducir de las líneas (viscosidad y producto del catálogo)
  const lineasAceite = (items || []).filter(esLineaAceite);
  const texto = lineasAceite.map((it) => it.desc || '').join(' ');
  const visc = (texto.match(/\b(0|5|10|15|20|25)\s*W\s*-?\s*(\d{2})\b/i) || []);
  const viscTxt = visc.length ? `${visc[1]}W-${visc[2]}` : '';
  const litros = lineasAceite.filter((it) => esLitros(it.unidad)).reduce((s, it) => s + (Number(it.cant) || 0), 0);
  const ac = lineasAceite.map((it) => aceiteDeLinea(it.desc)).find(Boolean) || db.aceites.find((a) => norm(texto).includes(norm(a.marca)) && (!viscTxt || norm(a.viscosidad).replace(/\s/g, '') === norm(viscTxt)) && norm(texto).includes(norm(a.linea)))
    || db.aceites.find((a) => norm(texto).includes(norm(a.marca)) && viscTxt && norm(a.viscosidad).replace(/\s/g, '') === norm(viscTxt));
  const u = ultimoServicio(v.id);
  let dlg = document.getElementById('modal-aceite-auto');
  if (!dlg) { dlg = document.createElement('dialog'); dlg.id = 'modal-aceite-auto'; document.body.appendChild(dlg); }
  dlg.innerHTML = `<form id="form-aceite-auto" novalidate>
    <h3>Registrar cambio de aceite</h3>
    <p class="hint">El ${esc(etiqueta)} incluye aceite de motor${litros ? ` (${fmtNum(litros)} L)` : ''}. Se registrará el cambio de aceite en <strong>Servicios</strong> para ${esc(etiquetaVehiculo(v))}.${u ? `<br>Último cambio: ${fmtFecha(u.fecha)} a ${fmtKm(u.km)}.` : ''}</p>
    <div class="grid">
      <label>Fecha *<input name="fecha" type="date" required value="${esc(fecha || hoyISO())}"></label>
      <label>KM actual *<input name="km" class="km" inputmode="numeric" required autocomplete="off"></label>
      <label>Próximo KM *<input name="proximoKm" class="km" inputmode="numeric" required autocomplete="off"></label>
      <label>Filtro<input name="filtro" list="lista-filtros" value="${esc(u?.filtro || '')}"></label>
      <label>SKU del filtro<input name="sku" class="upper" value="${esc(u?.sku || '')}"></label>
    </div>
    <h4 class="subtitulo">Aceite</h4>
    <div id="aceite-auto"></div>
    <p class="aviso-error" id="aceite-auto-error" role="alert" hidden></p>
    <div class="actions acciones-aceite-auto u-mt12">
      <button type="button" class="btn ghost" data-aa="no-registrar" title="El aceite se vende para llevar: no se registra servicio para este trabajo">No registrar (venta para llevar)</button>
      <span class="espacio"></span>
      <button type="button" class="btn ghost" data-aa="omitir">Ahora no</button>
      <button class="btn primary">Registrar servicio</button>
    </div>
  </form>`;
  const f = dlg.querySelector('form');
  const aceiteEd = prepararAceite(dlg.querySelector('#aceite-auto'));
  if (ac) aceiteEd.set({ aceiteId: ac.id, aceiteMarca: ac.marca, aceiteViscosidad: ac.viscosidad, aceiteTipo: ac.tipo });
  else if (u) aceiteEd.set(u);
  else if (viscTxt) aceiteEd.set({ aceiteViscosidad: viscTxt });
  // El próximo KM se propone solo (KM + intervalo) mientras no se escriba a mano
  let proxManual = false;
  f.proximoKm.addEventListener('input', () => (proxManual = true));
  f.km.addEventListener('input', () => {
    const km = parseKm(f.km.value);
    if (!proxManual) f.proximoKm.value = Number.isFinite(km) ? fmtNum(km + CONFIG.kmIntervalo) : '';
  });
  dlg.showModal();
  f.km.focus();
  return new Promise((resolve) => {
    const terminar = () => { dlg.close(); resolve(); };
    dlg.oncancel = (e) => { e.preventDefault(); terminar(); };
    f.querySelector('[data-aa="omitir"]').onclick = terminar;
    f.querySelector('[data-aa="no-registrar"]').onclick = async () => {
      marcarSinServicioAceite(docId);
      await guardar();
      toast('Sin servicio: el aceite queda como venta para llevar');
      terminar();
    };
    f.onsubmit = async (e) => {
      e.preventDefault();
      const err = (t, campo) => { const p = f.querySelector('#aceite-auto-error'); p.textContent = t; p.hidden = false; campo?.focus(); };
      const km = parseKm(f.km.value), proximoKm = parseKm(f.proximoKm.value);
      if (!Number.isFinite(km)) return err('Escribe el KM actual del vehículo: es obligatorio para registrar el cambio de aceite.', f.km);
      if (!Number.isFinite(proximoKm)) return err('Escribe el próximo KM.', f.proximoKm);
      // Mismo vehículo y mismo KM ya registrado: es el mismo cambio de aceite, se vincula
      const mismo = serviciosDe(v.id).find((s) => s.km === km);
      if (mismo) {
        if (!await confirmar(`Ya hay un cambio de aceite de este vehículo a ${fmtKm(km)} (registrado el ${fmtFecha(mismo.fecha)}). ¿Vincular este documento a ese servicio en lugar de crear otro?`, { si: 'Vincular', no: 'Volver' })) return;
        mismo.docIds = [...new Set([...(mismo.docIds || []), ...ids])];
        await guardar();
        toast(`Vinculado al cambio de aceite del ${fmtFecha(mismo.fecha)}`);
        terminar();
        return;
      }
      if (u && Number.isFinite(u.km) && km < u.km && !await confirmar(`El KM (${fmtKm(km)}) es menor que el del último cambio (${fmtKm(u.km)}). ¿Guardar de todas formas?`)) return;
      if (proximoKm <= km && !await confirmar('El próximo KM es menor o igual al KM actual. ¿Guardar de todas formas?')) return;
      const aceite = aceiteEd.leer();
      if (!aceite.aceiteMarca || !aceite.aceiteViscosidad || !aceite.aceiteTipo) return err('Completa el aceite: elige un producto del catálogo o escribe marca, viscosidad y tipo.');
      db.servicios.push({
        id: uid(), vehiculoId: v.id, tipo: 'aceite', fecha: f.fecha.value || hoyISO(), km, proximoKm,
        ...aceite, filtro: f.filtro.value.trim(), sku: f.sku.value.trim().toUpperCase(), revisiones: '',
        recordatorioEnviado: null, docIds: [...ids], origenDoc: etiqueta.slice(0, 80), creado: new Date().toISOString(),
      });
      await guardar();
      toast(`Cambio de aceite registrado en Servicios · ${v.placa}`);
      terminar();
    };
  });
}

asegurarCambioAceite.avisados = new Set();

// ===================== RECORDATORIOS =====================
function candidatosRecordatorio() {
  return db.vehiculos.map((v) => ({ v, c: cliente(v.clienteId), s: ultimoServicio(v.id), e: estadoVehiculo(v.id) }))
    .filter((x) => x.s && x.c);
}

function tarjetaRecordatorio({ v, c, s, e }, modo) {
  const msg = mensajeRecordatorio(c, v, s);
  let acciones = '';
  if (modo === 'pendiente') {
    acciones = `<button class="btn small wa" data-act="enviar" data-sid="${s.id}">Enviar por WhatsApp</button>
      <button class="btn small ghost" data-act="marcar" data-sid="${s.id}">Marcar como enviado</button>
      <button class="btn small ghost" data-act="agendar" data-vid="${v.id}">Agendar cita</button>`;
  } else if (modo === 'proximo') {
    acciones = `<button class="btn small ghost" data-act="mensaje" data-vid="${v.id}">Enviar ahora</button>`;
  } else if (modo === 'enviado') {
    acciones = `<button class="btn small ghost" data-act="agendar" data-vid="${v.id}">Agendar cita</button>
      <button class="btn small ghost" data-act="reenviar" data-sid="${s.id}">Reenviar</button>
      <button class="btn small ghost" data-act="desmarcar" data-sid="${s.id}">Deshacer envío</button>`;
  }
  const info = modo === 'pendiente' ? `<span class="estado vencido">Desde ${fmtFecha(e.vence)}</span>`
    : modo === 'proximo' ? `<span class="estado pronto">${fmtFecha(e.vence)} (en ${e.dias} d)</span>`
      : `<span class="estado aldia">Enviado ${fmtFecha(s.recordatorioEnviado)}</span>`;
  return `<div class="recordatorio">
    <div class="top"><div><strong>${esc(c.nombre)}</strong> · ${esc(c.telefono)} · ${esc(v.marca)} ${esc(v.modelo)} · <strong>${esc(v.placa)}</strong></div>${info}</div>
    ${modo === 'pendiente' ? `<div class="mensaje">${esc(msg)}</div>` : `<small class="hint">Último cambio: ${fmtFecha(s.fecha)} a ${fmtKm(s.km)}</small>`}
    ${acciones ? `<div class="actions u-mt8">${acciones}</div>` : ''}
  </div>`;
}

function renderRecordatorios() {
  const todos = candidatosRecordatorio();
  const pendientes = todos.filter((x) => x.e.clave === 'vencido' && !x.s.recordatorioEnviado).sort((a, b) => a.e.vence.localeCompare(b.e.vence));
  const proximos = todos.filter((x) => x.e.clave !== 'vencido' && x.e.dias <= 30).sort((a, b) => a.e.dias - b.e.dias);
  const enviados = todos.filter((x) => x.s.recordatorioEnviado).sort((a, b) => b.s.recordatorioEnviado.localeCompare(a.s.recordatorioEnviado)).slice(0, 20);
  $('#lista-pendientes').innerHTML = pendientes.map((x) => tarjetaRecordatorio(x, 'pendiente')).join('') || '<p class="vacio">No hay recordatorios pendientes hoy.</p>';
  $('#lista-proximos').innerHTML = proximos.map((x) => tarjetaRecordatorio(x, 'proximo')).join('') || '<p class="vacio">Nada en los próximos 30 días.</p>';
  $('#lista-enviados').innerHTML = enviados.map((x) => tarjetaRecordatorio(x, 'enviado')).join('') || '<p class="vacio">Aún no se han enviado recordatorios.</p>';
  // Seguimiento de reparaciones a los 6 meses
  const reps = candidatosReparacion().filter((x) => !x.enviado && x.vence <= hoyISO()).sort((a, b) => a.vence.localeCompare(b.vence));
  $('#lista-reparaciones-rec').innerHTML = reps.map(tarjetaRecReparacion).join('') || '<p class="vacio">No hay seguimientos de reparaciones pendientes.</p>';
  const total = pendientes.length + reps.length;
  const b = $('#badge-recordatorios'); b.textContent = total; b.hidden = !total;
}

// ===================== INICIO (resumen decorativo) =====================
function renderInicio() {
  const cont = $('#tab-inicio'); if (!cont) return;
  const hoy = hoyISO();
  const hora = new Date().getHours();
  const saludo = hora < 12 ? 'Buenos días' : hora < 19 ? 'Buenas tardes' : 'Buenas noches';
  const limite = sumarDias(hoy, 7);
  const citas = db.citas.filter((c) => c.estado === 'pendiente' && c.fecha >= hoy && c.fecha <= limite)
    .sort((a, b) => (a.fecha + (a.hora || '')).localeCompare(b.fecha + (b.hora || '')));
  const citasHoy = citas.filter((c) => c.fecha === hoy).length;
  const recs = candidatosRecordatorio().filter((x) => (x.e.clave === 'vencido' && !x.s.recordatorioEnviado) || (x.e.clave !== 'vencido' && x.e.dias <= 30))
    .sort((a, b) => a.e.vence.localeCompare(b.e.vence));
  const recsPend = recs.filter((x) => x.e.clave === 'vencido').length;
  const segRep = candidatosReparacion().filter((x) => !x.enviado && x.vence <= hoy).length;
  const repProceso = (db.reparaciones || []).filter((r) => r.estado === 'en_proceso' && !(db.reparaciones || []).some((x) => x.reemplazaA === r.id)).length;
  const revAbiertas = (db.revisiones || []).filter((r) => r.estado === 'abierta' && r.numero).length;
  const mes = (iso) => parseISO(iso).toLocaleDateString('es-VE', { month: 'short' }).replace('.', '');
  const dia = (iso) => parseISO(iso).getDate();
  const cuando = (iso) => (iso === hoy ? 'Hoy' : iso === sumarDias(hoy, 1) ? 'Mañana' : (() => { const t = parseISO(iso).toLocaleDateString('es-VE', { weekday: 'long' }); return t.charAt(0).toUpperCase() + t.slice(1); })());
  const tile = (n, t, cls, tab) => `<button type="button" class="ini-tile ${cls}" data-ini="${tab}"><strong>${n}</strong><span>${t}</span></button>`;
  const admin = !document.body.classList.contains('rol-taller');
  cont.innerHTML = `
    <div class="card ini-hero">
      <div>
        <div class="ini-saludo">${saludo}</div>
        <div class="ini-fecha">${esc(fechaLarga(hoy))}</div>
      </div>
      <img src="img/logo.png" alt="" class="ini-logo">
    </div>
    <div class="ini-tiles">
      ${tile(citasHoy, citasHoy === 1 ? 'cita hoy' : 'citas hoy', 'azul', 'citas')}
      ${admin ? tile(recsPend + segRep, 'recordatorios pendientes', recsPend + segRep ? 'rojo' : 'verde', 'recordatorios') : ''}
      ${tile(repProceso, repProceso === 1 ? 'reparación en proceso' : 'reparaciones en proceso', 'naranja', 'presupuestos')}
      ${tile(revAbiertas, revAbiertas === 1 ? 'revisión abierta' : 'revisiones abiertas', 'gris', 'revisiones')}
    </div>
    ${admin && typeof resumenInicioHTML === 'function' ? resumenInicioHTML() : ''}
    <div class="ini-cols">
      <div class="card">
        <h3 class="ini-tit">Próximas citas <small>(7 días)</small></h3>
        ${citas.slice(0, 6).map((ct) => { const t = tituloCita(ct); return `
          <div class="ini-fila">
            <div class="ini-dia"><b>${dia(ct.fecha)}</b><span>${mes(ct.fecha)}</span></div>
            <div class="ini-info"><strong>${esc(t.nombre)}</strong><small>${esc(motivoCita(ct) || '')}${t.veh ? ' · ' + esc(t.veh) : ''}</small></div>
            <div class="ini-cuando">${cuando(ct.fecha)}${ct.hora ? '<br>' + esc(fmtHora12(ct.hora)) : ''}</div>
          </div>`; }).join('') || '<p class="vacio">No hay citas en los próximos 7 días.</p>'}
        ${citas.length > 6 ? `<p class="hint">y ${citas.length - 6} más…</p>` : ''}
      </div>
      <div class="card">
        <h3 class="ini-tit">Próximos cambios de aceite</h3>
        ${recs.slice(0, 6).map(({ v, c, e }) => `
          <div class="ini-fila">
            <div class="ini-dia ${e.clave}"><b>${dia(e.vence)}</b><span>${mes(e.vence)}</span></div>
            <div class="ini-info"><strong>${esc(c.nombre)}</strong><small>${esc(v.marca)} ${esc(v.modelo)} · ${esc(v.placa)}</small></div>
            <div class="ini-cuando"><span class="estado ${e.clave}">${e.clave === 'vencido' ? 'Vencido' : `En ${e.dias} d`}</span></div>
          </div>`).join('') || '<p class="vacio">Nada pendiente en los próximos 30 días.</p>'}
        ${segRep && admin ? `<p class="hint u-mb0">Además hay ${segRep} seguimiento(s) de reparación pendiente(s).</p>` : ''}
      </div>
    </div>
    <div class="card ini-stickers">
      <h3 class="ini-tit">Stickers del taller</h3>
      ${Object.entries(STICKERS_TALLER).map(([clave, s]) => `
        <div class="ini-sticker-fila">
          <div class="ini-info"><strong>${esc(s.nombre)}</strong><small>“${esc(s.linea)}, ${esc(s.aviso.toLowerCase())} ${esc(s.plazo.toLowerCase())}” · etiqueta completa 13 × 7,6 cm, horizontal</small></div>
          <div class="enlace-botones u-m0">
            <button type="button" class="btn small primary" data-sticker-taller="${clave}" data-accion="imprimir">Imprimir</button>
            <button type="button" class="btn small ghost" data-sticker-taller="${clave}" data-accion="descargar">Descargar imagen</button>
          </div>
        </div>`).join('')}
      <p class="hint u-m-t8">En la computadora elige la impresora térmica, tamaño 76 × 130 mm y márgenes "Ninguno". En tablet o teléfono usa <em>Descargar imagen</em> e imprímela desde la app de la impresora.</p>
    </div>`;
  $$('#tab-inicio [data-sticker-taller]').forEach((b) => (b.onclick = async () => {
    try {
      if (b.dataset.accion === 'descargar') await descargarStickerTaller(b.dataset.stickerTaller);
      else await imprimirStickerTaller(b.dataset.stickerTaller);
    } catch (err) { toast(err.message || 'No se pudo preparar el sticker.'); }
  }));
}

// ---------- Recordatorio de seguimiento 6 meses después de la última reparación ----------
// Se registra en "mensajes" (no en la reparación, que puede estar cerrada y bloqueada).
function candidatosReparacion() {
  const ultimas = {};
  (db.reparaciones || []).filter((r) => r.estado === 'culminado' && r.fechaCierre && !(db.reparaciones || []).some((x) => x.reemplazaA === r.id)).forEach((r) => {
    const k = r.vehiculoId || r.id;
    if (!ultimas[k] || r.fechaCierre > ultimas[k].fechaCierre) ultimas[k] = r;
  });
  return Object.values(ultimas).map((r) => ({
    r, vence: sumarMeses(r.fechaCierre, 6),
    enviado: (db.mensajes || []).find((m) => m.tipo === 'recordatorio-reparacion' && m.reparacionId === r.id),
  }));
}
function datosContactoRep(r) {
  const v = r.vehiculoId && vehiculo(r.vehiculoId); const c = v && cliente(v.clienteId);
  return { nombre: c?.nombre || r.cliente, telefono: c?.telefono || r.telefono, vehiculo: v ? `${v.marca} ${v.modelo}` : (r.vehiculo || '').split(' · ')[0], placa: v?.placa || (r.vehiculo || '').split(' · ')[1] || '' };
}
function mensajeRecReparacion(r) {
  const d = datosContactoRep(r);
  return rellenarMensaje('reparacion', { nombre: d.nombre, vehiculo: d.vehiculo, placa: d.placa, fecha: fmtFecha(r.fechaCierre) });
}
function tarjetaRecReparacion({ r, vence }) {
  const d = datosContactoRep(r);
  return `<div class="recordatorio">
    <div class="top"><div><strong>${esc(d.nombre)}</strong> · ${esc(d.telefono)} · ${esc(d.vehiculo)} · <strong>${esc(d.placa)}</strong></div>
      <span class="estado vencido">Desde ${fmtFecha(vence)}</span></div>
    <small class="hint">Reparación ${typeof numRep === 'function' ? numRep(r.numero) : ''} culminada el ${fmtFecha(r.fechaCierre)}</small>
    <div class="mensaje">${esc(mensajeRecReparacion(r))}</div>
    <div class="actions u-mt8">
      <button class="btn small wa" data-act="enviar-rep" data-repid="${r.id}">Enviar por WhatsApp</button>
      <button class="btn small ghost" data-act="marcar-rep" data-repid="${r.id}">Marcar como enviado</button>
    </div>
  </div>`;
}
async function registrarRecReparacion(r, abrir) {
  const d = datosContactoRep(r);
  if (abrir) {
    if (soloDigitos(d.telefono).length < 10) { alert('Este cliente no tiene un teléfono válido registrado.'); return; }
    abrirWhatsApp(d.telefono, mensajeRecReparacion(r));
  }
  db.mensajes.push({ id: uid(), vehiculoId: r.vehiculoId || null, reparacionId: r.id, telefono: d.telefono, tipo: 'recordatorio-reparacion', texto: `Seguimiento 6 meses · reparación ${typeof numRep === 'function' ? numRep(r.numero) : ''}`, fecha: hoyISO(), creado: new Date().toISOString() });
  await guardar();
}

async function marcarEnviado(sid, valor) {
  const s = db.servicios.find((x) => x.id === sid);
  s.recordatorioEnviado = valor ? hoyISO() : null;
  await guardar();
}

// ===================== ENVÍO MANUAL DE MENSAJES =====================
function formMensaje(preVid = null, preTipo = null) {
  let vidSel = preVid;
  const tipoInicial = preTipo || (preVid && ultimoServicio(preVid) ? 'recordatorio' : 'libre');
  abrirModal(`
    <div class="form-head"><h3>Enviar mensaje por WhatsApp</h3><button class="btn small ghost" data-act="cerrar">Cerrar</button></div>
    <form id="form-mensaje">
      <fieldset><legend>Destinatario</legend>
        <div id="msg-veh" class="seleccion u-m0-b8"></div>
        <input id="msg-buscar" type="search" placeholder="Buscar cliente por nombre, teléfono o placa…">
        <div id="msg-res" class="picker-list"></div>
        <div class="grid u-mt8">
          <label>Teléfono<input name="telefono" required placeholder="0414-1234567"></label>
          <label>Plantilla<select name="tipo">${Object.entries(PLANTILLAS).map(([k, p]) => `<option value="${k}" ${k === tipoInicial ? 'selected' : ''}>${p.nombre}</option>`).join('')}</select></label>
        </div>
      </fieldset>
      <label>Mensaje (puedes editarlo)<textarea name="texto" rows="7" required></textarea></label>
      <label id="msg-marcar-wrap" class="u-mt8 u-fw400" hidden><input type="checkbox" name="marcar" checked class="u-w-auto u-mr6">Marcar el recordatorio de aceite como enviado</label>
      <p class="hint u-mt8">Se abrirá WhatsApp con el mensaje listo; solo tienes que presionar enviar. Puedes poner tu propio número para hacer una prueba (si es de otro país, escríbelo con <strong>+</strong> y su código, ej. +1 305 555 1234).</p>
      <div class="actions"><button type="button" class="btn ghost" data-act="cerrar">Cancelar</button><button class="btn wa">Abrir en WhatsApp</button></div>
    </form>`);
  const f = $('#form-mensaje');
  const datos = () => {
    const v = vidSel && vehiculo(vidSel);
    return v ? { v, c: cliente(v.clienteId), s: ultimoServicio(v.id) } : { v: null, c: { nombre: '' }, s: null };
  };
  const aplicarPlantilla = () => {
    const { v, c, s } = datos();
    const tipo = f.tipo.value;
    let texto = v || tipo !== 'recordatorio' ? PLANTILLAS[tipo].texto(c, v, s) : null;
    if (texto === null) texto = v ? '(Este vehículo no tiene cambios de aceite registrados. Elige otra plantilla.)' : '(Selecciona un cliente para usar esta plantilla.)';
    f.texto.value = texto.replace('Hola , ', 'Hola, ').replace('Hola  ', 'Hola ');
    $('#msg-marcar-wrap').hidden = !(tipo === 'recordatorio' && s);
  };
  const pintarVeh = () => {
    const { v, c } = datos();
    $('#msg-veh').innerHTML = v
      ? `<strong>${esc(c.nombre)}</strong> · ${esc(v.marca)} ${esc(v.modelo)} · ${esc(v.placa)} <button type="button" class="btn tiny ghost" id="msg-quitar">Quitar</button>`
      : '<span class="hint">Ningún cliente seleccionado. Busca uno o escribe un teléfono directamente.</span>';
    if (v) f.telefono.value = c.telefono;
    const q = $('#msg-quitar'); if (q) q.onclick = () => { vidSel = null; f.telefono.value = ''; pintarVeh(); aplicarPlantilla(); };
  };
  pintarVeh(); aplicarPlantilla();
  f.tipo.onchange = aplicarPlantilla;
  $('#msg-buscar').oninput = (e) => {
    const lista = buscarVehiculos(e.target.value).slice(0, 6);
    $('#msg-res').innerHTML = lista.map((v) => `<div class="resultado" data-pick="${v.id}"><div><strong>${esc(cliente(v.clienteId).nombre)}</strong><br><small>${esc(v.marca)} ${esc(v.modelo)}</small></div><strong>${esc(v.placa)}</strong></div>`).join('');
  };
  $('#msg-res').onclick = (e) => {
    const r = e.target.closest('[data-pick]'); if (!r) return;
    vidSel = r.dataset.pick; $('#msg-res').innerHTML = ''; $('#msg-buscar').value = '';
    if (f.tipo.value === 'recordatorio' && !ultimoServicio(vidSel)) f.tipo.value = 'libre';
    pintarVeh(); aplicarPlantilla();
  };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const tel = f.telefono.value.trim(); const texto = f.texto.value.trim();
    if (soloDigitos(tel).length < 10) { alert('Revisa el teléfono: debe tener al menos 10 dígitos (ej. 0414-1234567).'); return; }
    if (texto.startsWith('(')) { alert('El mensaje no es válido. Elige otra plantilla o escribe el texto.'); return; }
    abrirWhatsApp(tel, texto);
    const { s } = datos();
    db.mensajes = db.mensajes || [];
    db.mensajes.push({ id: uid(), vehiculoId: vidSel, telefono: tel, tipo: f.tipo.value, texto, fecha: hoyISO(), creado: new Date().toISOString() });
    if (f.tipo.value === 'recordatorio' && s && f.marcar.checked) s.recordatorioEnviado = hoyISO();
    await guardar(); cerrarModal(); toast('Mensaje abierto en WhatsApp');
  };
}

// ===================== CITAS / CALENDARIO =====================
let calMes = (() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); })();
let diaSel = hoyISO();

function citasDel(iso) { return db.citas.filter((c) => c.fecha === iso).sort((a, b) => (a.hora || '').localeCompare(b.hora || '')); }
function tituloCita(ct) {
  const v = ct.vehiculoId && vehiculo(ct.vehiculoId);
  const c = v ? cliente(v.clienteId) : null;
  return { nombre: c ? c.nombre : ct.nombreLibre || 'Sin cliente', veh: v ? `${v.marca} ${v.modelo} · ${v.placa}` : (ct.vehiculoLibre || ''), tel: c ? c.telefono : ct.telefonoLibre || '' };
}

function renderCalendario() {
  const t = calMes.toLocaleDateString('es-VE', { month: 'long', year: 'numeric' });
  $('#cal-titulo').textContent = t.charAt(0).toUpperCase() + t.slice(1);
  const primero = new Date(calMes);
  const offset = (primero.getDay() + 6) % 7; // lunes = 0
  const inicio = new Date(primero); inicio.setDate(1 - offset);
  const hoy = hoyISO();
  let html = '';
  for (let i = 0; i < 42; i++) {
    const d = new Date(inicio); d.setDate(inicio.getDate() + i);
    const iso = isoDe(d);
    const cs = citasDel(iso);
    const cls = ['cal-dia', d.getMonth() !== calMes.getMonth() && 'otro-mes', iso === hoy && 'hoy', iso === diaSel && 'sel', cs.length && 'tiene'].filter(Boolean).join(' ');
    html += `<div class="${cls}" data-dia="${iso}"><span class="num">${d.getDate()}</span>${cs.slice(0, 3).map((ct) => `<span class="ev ${ct.estado}">${esc(ct.hora || '')} ${esc(tituloCita(ct).nombre)}</span>`).join('')}${cs.length > 3 ? `<span class="ev">+${cs.length - 3} más</span>` : ''}</div>`;
    if (i === 34 && d.getMonth() !== calMes.getMonth()) break; // 5 semanas bastan
  }
  $('#cal-grid').innerHTML = html;
  renderDia();
}

function renderDia() {
  const d = parseISO(diaSel);
  $('#dia-titulo').textContent = d.toLocaleDateString('es-VE', { weekday: 'long', day: 'numeric', month: 'long' });
  const cs = citasDel(diaSel);
  $('#dia-citas').innerHTML = cs.map((ct) => {
    const t = tituloCita(ct);
    return `<div class="cita ${ct.estado}" data-cid="${ct.id}">
      <strong>${esc(ct.hora ? fmtHora12(ct.hora) : 'Sin hora')} · ${esc(motivoCita(ct))}</strong>
      <small>${esc(t.nombre)}${t.veh ? ' · ' + esc(t.veh) : ''}</small>
      ${ct.notas ? `<small>${esc(ct.notas)}</small>` : ''}
      ${ct.estado !== 'pendiente' ? `<small>${ct.estado === 'completada' ? '✔ Completada' : '✖ Cancelada'}</small>` : ''}
      ${ct.estado === 'pendiente' ? `
        <div class="cita-avisos">
          ${ct.avisoCliente ? `<span class="aviso-ok">✔ Cliente avisado ${fmtFecha(ct.avisoCliente).slice(0, 5)}</span>` : ''}
          ${ct.avisoGrupo ? `<span class="aviso-ok">✔ Equipo avisado ${fmtFecha(ct.avisoGrupo).slice(0, 5)}</span>` : ''}
        </div>
        <div class="cita-acciones">
          <button type="button" class="btn tiny wa" data-cact="cliente">${ct.avisoCliente ? 'Recordar de nuevo' : 'Recordar al cliente'}</button>
          <button type="button" class="btn tiny ghost" data-cact="grupo">${ct.avisoGrupo ? 'Reenviar al grupo' : 'Avisar al equipo'}</button>
        </div>` : ''}
    </div>`;
  }).join('') || '<p class="vacio">Sin citas este día.</p>';
}

// ---------- Avisos de citas por WhatsApp ----------
function fmtHora12(h) {
  if (!/^\d{2}:\d{2}$/.test(h || '')) return '';
  let [hh, mm] = h.split(':').map(Number);
  const suf = hh < 12 ? 'a. m.' : 'p. m.';
  hh = hh % 12 || 12;
  return `${hh}:${String(mm).padStart(2, '0')} ${suf}`;
}
function fechaLarga(iso) {
  const t = parseISO(iso).toLocaleDateString('es-VE', { weekday: 'long', day: 'numeric', month: 'long' }).replace(',', '');
  return t.charAt(0).toUpperCase() + t.slice(1);
}
function vehiculoCita(ct) {
  const v = ct.vehiculoId && vehiculo(ct.vehiculoId);
  return v ? { modelo: `${v.marca} ${v.modelo}`, placa: v.placa } : { modelo: ct.vehiculoLibre || '', placa: '' };
}

// Mensaje para el cliente (recordatorio de su cita)
// Motivo de la cita (si es "Otro", el texto que se escribió)
const motivoCita = (ct) => (ct.servicio === 'Otro' ? (ct.motivoOtro || 'Otro') : ct.servicio);

function varsCita(ct) {
  const t = tituloCita(ct); const v = vehiculoCita(ct);
  return {
    nombre: t.nombre && t.nombre !== 'Sin cliente' ? t.nombre : '', vehiculo: v.modelo || 'vehículo', placa: v.placa,
    fecha: fechaLarga(ct.fecha).toLowerCase(), hora: ct.hora ? fmtHora12(ct.hora) : 'hora por confirmar',
    motivo: motivoCita(ct).toLowerCase(),
  };
}

// Mensaje para el cliente (recordatorio de su cita) — editable en Configuración
function mensajeCitaCliente(ct) {
  return rellenarMensaje('citaCliente', varsCita(ct)).replace(/^Hola ,/, 'Hola,');
}

// Mensaje corto para el grupo del equipo (sin datos personales del cliente) — editable
function mensajeCitaGrupo(ct) {
  const vars = varsCita(ct);
  return rellenarMensaje('citaEquipo', { ...vars, fecha: fechaLarga(ct.fecha), motivo: motivoCita(ct) }).replace(/ · $/m, '');
}

async function enviarCitaCliente(ct) {
  let tel = tituloCita(ct).tel;
  if (soloDigitos(tel).length < 10) {
    tel = (await pedirTexto('Número de WhatsApp del cliente (ej: 0414-1234567):', tel || '') || '').trim();
    if (!tel) return;
    if (soloDigitos(tel).length < 10) { alert('El número debe tener al menos 10 dígitos.'); return; }
    if (!ct.vehiculoId) ct.telefonoLibre = tel;
  }
  const texto = mensajeCitaCliente(ct);
  abrirWhatsApp(tel, texto);
  ct.avisoCliente = hoyISO();
  db.mensajes.push({ id: uid(), vehiculoId: ct.vehiculoId || null, telefono: tel, tipo: 'cita', texto, fecha: hoyISO(), creado: new Date().toISOString() });
  await guardar();
  toast('Recordatorio de cita abierto en WhatsApp');
}

async function enviarCitaGrupo(ct) {
  // WhatsApp no permite abrir un grupo por enlace: se abre con el mensaje listo y se elige el grupo.
  abrirWhatsApp(null, mensajeCitaGrupo(ct));
  ct.avisoGrupo = hoyISO();
  await guardar();
  toast('Elige el grupo del equipo en WhatsApp y envía');
}

// El rol "taller" solo puede ver el calendario de citas (sin crear ni modificar)
const soloLectura = () => document.body.classList.contains('rol-taller');

function verCitaSoloLectura(ct) {
  const t = tituloCita(ct);
  abrirModal(`
    <div class="form-head"><h3>Cita</h3><button class="btn small ghost" data-act="cerrar">Cerrar</button></div>
    <div class="detalle-grid">
      <div><small>Fecha</small>${esc(fechaLarga(ct.fecha))}</div>
      <div><small>Hora</small>${esc(ct.hora ? fmtHora12(ct.hora) : 'Sin hora')}</div>
      <div><small>Motivo</small>${esc(motivoCita(ct))}</div>
      <div><small>Estado</small>${esc({ pendiente: 'Pendiente', completada: 'Completada', cancelada: 'Cancelada' }[ct.estado] || ct.estado)}</div>
      <div><small>Cliente</small>${esc(t.nombre)}</div>
      <div><small>Vehículo</small>${esc(t.veh || '—')}</div>
    </div>
    ${ct.notas ? `<p><small class="hint">Notas</small><br>${esc(ct.notas)}</p>` : ''}
    <p class="hint">Solo lectura: las citas las gestiona un administrador.</p>`);
}

function formCita(ct = null, preVid = null) {
  if (soloLectura()) { if (ct) verCitaSoloLectura(ct); return; }
  const nueva = !ct;
  ct = ct || { id: uid(), fecha: diaSel, hora: '', vehiculoId: preVid, servicio: 'Cambio de aceite', notas: '', estado: 'pendiente', nombreLibre: '', telefonoLibre: '', vehiculoLibre: '' };
  let vidSel = ct.vehiculoId || null;
  let otroDe = null; // cliente al que se le agrega un vehículo nuevo
  // Cliente sin vehículo registrado (registrado sin vehículo, o cita antigua con cliente escrito a mano)
  let sinVeh = { nombre: ct.vehiculoId ? '' : (ct.nombreLibre || ''), telefono: ct.vehiculoId ? '' : (ct.telefonoLibre || ''), vehiculo: ct.vehiculoId ? '' : (ct.vehiculoLibre || '') };
  const resumenVeh = () => {
    if (otroDe) {
      const c = cliente(otroDe);
      return `<strong>${esc(c.nombre)}</strong> · nuevo vehículo <button type="button" class="btn tiny ghost" id="quitar-veh">Cancelar</button>
        <div id="cita-otro-veh" class="u-mt8">${camposVehiculoHTML()}</div>`;
    }
    if (!vidSel && sinVeh.nombre) {
      return `<strong>${esc(sinVeh.nombre)}</strong>${sinVeh.telefono ? ' · ' + esc(sinVeh.telefono) : ''}${sinVeh.vehiculo ? ' · ' + esc(sinVeh.vehiculo) : ' · <span class="hint">sin vehículo registrado</span>'}
        <button type="button" class="btn tiny ghost" id="quitar-veh">Cambiar</button>`;
    }
    if (!vidSel) return '';
    const v = vehiculo(vidSel); const c = cliente(v.clienteId);
    return `<strong>${esc(c.nombre)}</strong> · ${esc(v.marca)} ${esc(v.modelo)} · ${esc(v.placa)}
      <button type="button" class="btn tiny ghost" id="otro-veh">+ Otro vehículo de este cliente</button>
      <button type="button" class="btn tiny ghost" id="quitar-veh">Quitar</button>`;
  };
  abrirModal(`
    <h3>${nueva ? 'Agendar cita' : 'Editar cita'}</h3>
    <form id="form-cita">
      <div class="grid">
        <label>Fecha<input name="fecha" type="date" required value="${ct.fecha}"></label>
        <label>Hora<input name="hora" type="time" value="${esc(ct.hora)}"></label>
        <label>Motivo<select name="servicio" id="cita-motivo">${[...motivosCita(), 'Otro'].map((t) => `<option ${t === ct.servicio ? 'selected' : ''}>${esc(t)}</option>`).join('')}${[...motivosCita(), 'Otro'].includes(ct.servicio) ? '' : `<option selected>${esc(ct.servicio)}</option>`}</select></label>
        <label id="cita-motivo-otro-wrap" ${ct.servicio === 'Otro' ? '' : 'hidden'}>Escribe el motivo *<input name="motivoOtro" value="${esc(ct.motivoOtro || '')}" placeholder="Ej: instalación de suspensión"></label>
        <label>Estado<select name="estado">
          <option value="pendiente" ${ct.estado === 'pendiente' ? 'selected' : ''}>Pendiente</option>
          <option value="completada" ${ct.estado === 'completada' ? 'selected' : ''}>Completada</option>
          <option value="cancelada" ${ct.estado === 'cancelada' ? 'selected' : ''}>Cancelada</option>
        </select></label>
      </div>
      <fieldset class="u-mt12"><legend>Cliente / vehículo</legend>
        <div id="cita-veh" class="seleccion u-m0-b8">${resumenVeh()}</div>
        <input id="cita-buscar" type="search" placeholder="Buscar cliente registrado por nombre, teléfono o placa…">
        <div id="cita-res" class="picker-list"></div>
        <div id="cita-crear">${camposClienteNuevoHTML({}, 'cita-nuevo-cliente', { vehiculoOpcional: true, placaOpcional: true })}</div>
      </fieldset>
      <label>Notas<textarea name="notas" rows="2">${esc(ct.notas)}</textarea></label>
      <div class="actions u-mt12">
        ${nueva ? '' : '<button type="button" class="btn danger u-mr-auto" id="borrar-cita">Eliminar</button>'}
        <button type="button" class="btn ghost" data-act="cerrar">Cancelar</button>
        <button class="btn primary">Guardar cita</button>
      </div>
    </form>`);
  const pintarVeh = () => {
    $('#cita-veh').innerHTML = resumenVeh();
    const hay = !!vidSel || !!otroDe || !!sinVeh.nombre;
    $('#cita-veh').hidden = !hay;
    $('#cita-buscar').hidden = hay; $('#cita-res').hidden = hay; $('#cita-crear').hidden = hay;
    const q = $('#quitar-veh'); if (q) q.onclick = () => { vidSel = null; otroDe = null; sinVeh = { nombre: '', telefono: '', vehiculo: '' }; pintarVeh(); };
    const o = $('#otro-veh'); if (o) o.onclick = () => { otroDe = vehiculo(vidSel).clienteId; vidSel = null; pintarVeh(); $('#cita-otro-veh [data-veh="marca"]').focus(); };
  };
  // Cliente nuevo registrado desde el módulo común: se usa en la cita
  const usarRegistrado = (r) => {
    if (r.vid) { vidSel = r.vid; sinVeh = { nombre: '', telefono: '', vehiculo: '' }; }
    else { const c = cliente(r.cid); vidSel = null; sinVeh = { nombre: c?.nombre || '', telefono: c?.telefono || '', vehiculo: '' }; }
    otroDe = null;
    $('#cita-crear').innerHTML = camposClienteNuevoHTML({}, 'cita-nuevo-cliente', { vehiculoOpcional: true, placaOpcional: true });
    pintarVeh();
  };
  $('#cita-crear').addEventListener('cliente-registrado', (e) => usarRegistrado(e.detail));
  pintarVeh();
  $('#cita-motivo').onchange = (e) => {
    const otro = e.target.value === 'Otro';
    $('#cita-motivo-otro-wrap').hidden = !otro;
    if (otro) $('#cita-motivo-otro-wrap input').focus();
  };
  $('#cita-buscar').oninput = (e) => {
    const lista = buscarVehiculos(e.target.value).slice(0, 6);
    $('#cita-res').innerHTML = lista.map((v) => `<div class="resultado" data-pick="${v.id}"><div><strong>${esc(cliente(v.clienteId).nombre)}</strong><br><small>${esc(v.marca)} ${esc(v.modelo)}</small></div><strong>${esc(v.placa)}</strong></div>`).join('');
  };
  $('#cita-res').onclick = (e) => {
    const r = e.target.closest('[data-pick]'); if (!r) return;
    vidSel = r.dataset.pick; otroDe = null; $('#cita-res').innerHTML = ''; $('#cita-buscar').value = ''; pintarVeh();
  };
  $('#form-cita').onsubmit = async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target).entries());
    if (otroDe) {
      const vid = await crearVehiculoCliente(otroDe, leerCamposVehiculo($('#cita-otro-veh')));
      if (!vid) return;
      vidSel = vid; otroDe = null;
    }
    // Si escribió un cliente nuevo pero no pulsó "Registrar", se registra ahora
    if (!vidSel && !sinVeh.nombre) {
      const box = $('#cita-crear .crear-cliente-box');
      if (!bloqueClienteConDatos(box)) { alert('Busca un cliente registrado o pulsa «+ Crear nuevo cliente».'); return; }
      const r = await registrarClienteDeBloque(box); if (!r) return;
      usarRegistrado(r);
    }
    const motivoOtro = d.servicio === 'Otro' ? (d.motivoOtro || '').trim() : '';
    if (d.servicio === 'Otro' && !motivoOtro) { alert('Escribe el motivo de la cita.'); $('#cita-motivo-otro-wrap input').focus(); return; }
    // Si cambia la fecha, la hora o el motivo, los avisos enviados quedan desactualizados
    if (!nueva && (ct.fecha !== d.fecha || ct.hora !== d.hora || ct.servicio !== d.servicio || (ct.motivoOtro || '') !== motivoOtro)) {
      if (ct.avisoCliente || ct.avisoGrupo) toast('La cita cambió: vuelve a avisar al cliente y al equipo');
      ct.avisoCliente = null; ct.avisoGrupo = null;
    }
    Object.assign(ct, {
      fecha: d.fecha, hora: d.hora, servicio: d.servicio, motivoOtro, estado: d.estado, notas: d.notas.trim(), vehiculoId: vidSel,
      nombreLibre: vidSel ? '' : sinVeh.nombre, telefonoLibre: vidSel ? '' : sinVeh.telefono, vehiculoLibre: vidSel ? '' : sinVeh.vehiculo,
    });
    if (nueva) { ct.creado = new Date().toISOString(); db.citas.push(ct); }
    diaSel = ct.fecha; const f = parseISO(ct.fecha); calMes = new Date(f.getFullYear(), f.getMonth(), 1);
    await guardar(); cerrarModal(); toast('Cita guardada');
  };
  const b = $('#borrar-cita');
  if (b) b.onclick = async () => { if (await confirmar('¿Eliminar esta cita?')) { db.citas = db.citas.filter((x) => x.id !== ct.id); await guardar(); cerrarModal(); } };
}

function agendarDesdeVehiculo(vid) {
  cerrarModal();
  irA('citas');
  if (diaSel < hoyISO()) diaSel = hoyISO();
  renderCalendario();
  formCita(null, vid);
}

// ===================== RENDER GENERAL =====================
function renderTodo() {
  renderListas();
  renderRegistros();
  renderRecordatorios();
  renderCalendario();
  renderCatalogo();
  renderInicio();
  if (typeof renderPresupuestos === 'function') renderPresupuestos(); // definido en presupuestos.js
  if (typeof renderRevisiones === 'function') renderRevisiones(); // definido en revisiones.js
  if (typeof renderReparaciones === 'function') renderReparaciones(); // definido en reparaciones.js
  if (typeof renderIngresos === 'function') renderIngresos(); // definido en ingresos.js
  if (typeof renderClientes === 'function') renderClientes(); // definido en clientes.js
  if (typeof renderNotas === 'function') renderNotas(); // definido en notas.js
  aceiteNuevo.refrescar();
}

// ===================== EVENTOS =====================
function init() {
  aceiteNuevo = prepararAceite($('#aceite-nuevo'));
  $('#btn-nuevo-aceite').onclick = () => formAceite();
  
  $('#catalogo-aceites').onclick = (e) => { const p = e.target.closest('[data-aid]'); if (p) formAceite(aceitePorId(p.dataset.aid)); };
  // Al entrar a una pestaña se muestra la vista limpia (lista / formulario nuevo),
  // salvo que haya cambios sin guardar en lo que se estaba editando.
  $$('.tab').forEach((b) => (b.onclick = () => {
    irA(b.dataset.tab);
    if (b.dataset.tab === 'inicio') renderInicio();
    if (b.dataset.tab === 'clientes' && typeof renderClientes === 'function') renderClientes();
    if (b.dataset.tab === 'servicios' && !svDirty) { limpiarFormulario(); irSubtabSv('historial'); }
    if (b.dataset.tab === 'revisiones' && typeof reiniciarVistaRevisiones === 'function') reiniciarVistaRevisiones();
    if (b.dataset.tab === 'presupuestos' && typeof reiniciarVistaPresupuestos === 'function') reiniciarVistaPresupuestos();
    if ((b.dataset.tab === 'notas' || b.dataset.tab === 'admin' || b.dataset.tab === 'cobrar') && typeof abrirSeccionNotas === 'function') abrirSeccionNotas(b.dataset.tab);
  }));
  $('#btn-conectar').onclick = conectarCarpeta;
  $('#btn-exportar').onclick = exportar;
  const selWa = $('#sel-whatsapp');
  selWa.value = preferenciaWhatsApp();
  selWa.onchange = () => { try { localStorage.setItem(WA_KEY, selWa.value); } catch { /* sin almacenamiento */ } toast(`Este dispositivo abrirá WhatsApp ${selWa.value === 'business' ? 'Business' : 'normal'}`); };
  $('#input-importar').onchange = (e) => { if (e.target.files[0]) importar(e.target.files[0]); e.target.value = ''; };

  // Nuevo registro
  $('#buscar-nuevo').oninput = renderResultadosNuevo;
  $('#resultados-nuevo').onclick = (e) => { const r = e.target.closest('[data-vid]'); if (r) seleccionarVehiculo(r.dataset.vid); };
  $('#btn-limpiar').onclick = limpiarClienteSv;
  // Cliente nuevo registrado desde el módulo común: se usa en el cambio de aceite
  // (sin borrar lo que ya se haya escrito del servicio)
  $('#sv-nuevo').addEventListener('cliente-registrado', (e) => {
    if (!e.detail?.vid) return;
    seleccionarVehiculo(e.detail.vid, true); svDirty = true;
  });
  $('#seleccion-actual').onclick = (e) => {
    const b = e.target.closest('[data-sv]'); if (!b) return;
    if (b.dataset.sv === 'otro-vehiculo') otroVehiculo();
    if (b.dataset.sv === 'cambiar') limpiarClienteSv();
  };
  $('#tab-inicio').onclick = (e) => {
    const t = e.target.closest('[data-ini]'); if (!t) return;
    const tab = t.dataset.ini;
    $(`.tab[data-tab="${tab}"]`)?.click();
    if (tab === 'presupuestos' && typeof irSubtabPres === 'function') irSubtabPres('reparaciones');
  };
  $('#btn-nuevo-sv').onclick = () => nuevoCambioAceite();
  $('#btn-volver-sv').onclick = volverListaSv;
  $('#btn-cancelar-sv').onclick = volverListaSv;
  form().addEventListener('input', () => (svDirty = true));
  form().addEventListener('change', () => (svDirty = true));
  window.addEventListener('beforeunload', (e) => { if (svDirty) { e.preventDefault(); e.returnValue = ''; } });
  form().onsubmit = guardarNuevo;
  // Campos de KM: se formatean con puntos de miles mientras se escribe.
  document.addEventListener('input', (e) => {
    if (!e.target.matches('input.km')) return;
    e.target.value = fmtNum(parseKm(e.target.value));
  });
  // Próximo KM = KM actual + 6.000 (se puede editar a mano).
  form().km.addEventListener('input', () => {
    const km = parseKm(form().km.value);
    form().proximoKm.value = Number.isFinite(km) ? fmtNum(km + CONFIG.kmIntervalo) : '';
  });

  // Registros
  $('#buscar-registros').oninput = renderRegistros;
  $('#filtro-estado').onchange = renderRegistros;
  $('#tabla-registros').onclick = (e) => { if (e.target.closest('[data-act]')) return; const r = e.target.closest('[data-vid]'); if (r) verDetalle(r.dataset.vid); };
  $('#btn-mensaje-manual').onclick = () => formMensaje();

  // Acciones dentro del modal y de recordatorios (delegación)
  document.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-act]'); if (!el) return;
    const { act, vid, sid } = el.dataset;
    switch (act) {
      case 'cerrar': cerrarModal(); break;
      case 'ver': e.preventDefault(); verDetalle(vid); break;
      case 'nuevo-cambio': cerrarModal(); nuevoCambioAceite(vid); break;
      case 'agendar': agendarDesdeVehiculo(vid); break;
      case 'editar-cv': editarClienteVehiculo(vid); break;
      case 'enlace': abrirEnlaceCliente(vid, 'servicios'); break;
      case 'mensaje': formMensaje(vid); break;
      case 'pdf-servicios': pdfServicios(vid); break;
      case 'enviar-rep':
      case 'marcar-rep': {
        const r = (db.reparaciones || []).find((x) => x.id === el.dataset.repid);
        if (r) await registrarRecReparacion(r, act === 'enviar-rep');
        break;
      }
      case 'presupuesto': cerrarModal(); irA('presupuestos'); nuevoPresupuesto(vid); break;
      case 'revision': cerrarModal(); irA('revisiones'); nuevaRevision(vid); break;
      case 'ver-rev': e.preventDefault(); cerrarModal(); irA('revisiones'); abrirRevision(el.dataset.rid); break;
      case 'editar-s': editarServicio(sid); break;
      case 'borrar-s': {
        const s = db.servicios.find((x) => x.id === sid);
        if (await confirmar(`¿Borrar el cambio de aceite del ${fmtFecha(s.fecha)}?`)) { db.servicios = db.servicios.filter((x) => x.id !== sid); await guardar(); verDetalle(s.vehiculoId); }
        break;
      }
      case 'borrar-v': {
        const v = vehiculo(vid);
        if (await confirmar(`¿Eliminar ${v.marca} ${v.modelo} (${v.placa}) y todo su historial? Esto no se puede deshacer.`)) {
          db.vehiculos = db.vehiculos.filter((x) => x.id !== vid);
          db.servicios = db.servicios.filter((x) => x.vehiculoId !== vid);
          db.revisiones = db.revisiones.filter((x) => x.vehiculoId !== vid);
          db.citas.forEach((c) => { if (c.vehiculoId === vid) c.vehiculoId = null; });
          // Si el cliente se queda sin vehículos, se elimina también.
          if (!db.vehiculos.some((x) => x.clienteId === v.clienteId)) db.clientes = db.clientes.filter((c) => c.id !== v.clienteId);
          await guardar(); cerrarModal(); toast('Vehículo eliminado');
        }
        break;
      }
      case 'enviar':
      case 'reenviar': {
        const s = db.servicios.find((x) => x.id === sid); const v = s && vehiculo(s.vehiculoId); const c = v && cliente(v.clienteId);
        if (!c) break;
        abrirWhatsApp(c.telefono, mensajeRecordatorio(c, v, s));
        if (act === 'enviar') marcarEnviado(sid, true);
        break;
      }
      case 'marcar': marcarEnviado(sid, true); break;
      case 'desmarcar': marcarEnviado(sid, false); break;
    }
  });
  $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') cerrarModal(); });

  // Calendario
  $('#cal-prev').onclick = () => { calMes.setMonth(calMes.getMonth() - 1); renderCalendario(); };
  $('#cal-next').onclick = () => { calMes.setMonth(calMes.getMonth() + 1); renderCalendario(); };
  $('#cal-hoy').onclick = () => { const d = new Date(); calMes = new Date(d.getFullYear(), d.getMonth(), 1); diaSel = hoyISO(); renderCalendario(); };
  $('#cal-grid').onclick = (e) => {
    const d = e.target.closest('[data-dia]'); if (!d) return;
    diaSel = d.dataset.dia;
    const f = parseISO(diaSel);
    if (f.getMonth() !== calMes.getMonth()) calMes = new Date(f.getFullYear(), f.getMonth(), 1);
    renderCalendario();
  };
  $('#dia-citas').onclick = (e) => {
    const c = e.target.closest('[data-cid]'); if (!c) return;
    const ct = db.citas.find((x) => x.id === c.dataset.cid); if (!ct) return;
    const b = e.target.closest('[data-cact]');
    if (b?.dataset.cact === 'cliente') return enviarCitaCliente(ct);
    if (b?.dataset.cact === 'grupo') return enviarCitaGrupo(ct);
    formCita(ct);
  };
  $('#btn-nueva-cita').onclick = () => formCita();

  // Cargar datos (en modo nube los carga nube.js después de iniciar sesión)
  if (MODO_NUBE) { document.body.classList.add('sin-sesion'); limpiarFormulario(); renderTodo(); return; }
  const local = leerLocal(); if (local) db = local;
  limpiarFormulario();
  renderTodo();
  if (!soportaCarpeta) setEstado('Guardando solo en este navegador (usa Chrome o Edge)', 'warn');
  else reconectar().then((ok) => { if (!ok) setEstado(local ? 'Datos en el navegador · conecta la carpeta' : 'Conecta la carpeta "datos"', 'warn'); });
}

init();

// Dirección pública de la app (para enlaces que se comparten con los clientes)
function urlPublica() {
  const u = (typeof NUBE_CONFIG !== 'undefined' && NUBE_CONFIG.urlPublica) || 'https://app.jacks4wd.com/';
  return u.endsWith('/') ? u : u + '/';
}
const urlGarantias = () => urlPublica() + 'garantias.html';

// ===================== ENLACE PÚBLICO DEL HISTORIAL (QR / NFC) =====================
// Cada vehículo puede tener una clave larga y aleatoria (v.token). El enlace
// historial.html#<clave> muestra SOLO el historial de ese vehículo, sin acceso al sistema.
// La clave va después de "#" para que no viaje al servidor de la página ni quede en sus registros.
const QR_LIB = {
  src: 'https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js',
  sri: 'sha512-ZDSPMa/JM1D+7kdg2x3BsruQ6T/JpJo3jWDWkCZsP+5yVyp1KfESqLI+7RqB5k24F7p2cV7i2YHh/890y6P6Sw==',
};
function cargarQR() {
  if (window.qrcode) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = QR_LIB.src; s.integrity = QR_LIB.sri; s.crossOrigin = 'anonymous'; s.referrerPolicy = 'no-referrer';
    s.onload = () => res(); s.onerror = () => rej(new Error('No se pudo cargar el generador de QR. Revisa la conexión a internet.'));
    document.head.appendChild(s);
  });
}
function nuevoToken() {
  const a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const out = [];
  while (out.length < 32) { for (const x of crypto.getRandomValues(new Uint8Array(48))) if (x < 248 && out.length < 32) out.push(a[x % 62]); }
  return out.join('');
}
const urlHistorial = (v) => urlPublica() + 'historial.html#' + v.token;
function crearQR(texto) { const q = qrcode(0, 'M'); q.addData(texto); q.make(); return q; }
function qrPNG(q, escala = 12, margen = 4) {
  const n = q.getModuleCount(); const lado = (n + margen * 2) * escala;
  const c = document.createElement('canvas'); c.width = c.height = lado;
  const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, lado, lado); ctx.fillStyle = '#000';
  for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (q.isDark(r, k)) ctx.fillRect((k + margen) * escala, (r + margen) * escala, escala, escala);
  return c.toDataURL('image/png');
}

// desde: 'servicios' (vuelve al detalle del vehículo) u otra pestaña (solo cierra la ventana)
let enlaceDesde = 'servicios';
async function abrirEnlaceCliente(vid, desde = null) {
  if (desde) enlaceDesde = desde;
  const v = vehiculo(vid); if (!v) return;
  const c = cliente(v.clienteId) || { nombre: '', telefono: '' };
  const url = v.token ? urlHistorial(v) : '';
  abrirModal(`
    <div id="enlace-cont">
      <div class="form-head"><h3>Historial del cliente</h3>${enlaceDesde === 'servicios' ? `<button class="btn small ghost" data-act="ver" data-vid="${v.id}">← Volver</button>` : '<button class="btn small ghost" data-act="cerrar">Cerrar</button>'}</div>
      <p class="hint">Enlace <strong>personal y privado</strong> para que ${esc(c.nombre)} vea el historial de servicios y reparaciones de su <strong>${esc(v.marca)} ${esc(v.modelo)} (${esc(v.placa)})</strong>, sin acceso al resto del sistema. Puedes grabarlo en un sticker NFC o imprimir el código QR.</p>
      ${!MODO_NUBE ? '<p class="hint u-error">El enlace muestra los datos guardados en la nube; en modo local no tendrá información.</p>' : ''}
      ${v.token ? `
        <div class="enlace-box">
          <div id="qr-box" class="qr-box">Generando QR…</div>
          <div class="enlace-datos">
            <label>Enlace<input id="enlace-url" readonly value="${esc(url)}"></label>
            <div class="enlace-botones">
              <button type="button" class="btn small primary" data-enl="copiar">Copiar enlace</button>
              <a class="btn small ghost" href="${esc(url)}" target="_blank" rel="noopener">Abrir</a>
              <button type="button" class="btn small wa" data-enl="wa">Enviar por WhatsApp</button>
              <button type="button" class="btn small ghost" data-enl="png">Descargar solo el QR</button>
            </div>
            <div id="sticker-box">${bloqueStickersHTML(v)}</div>
            <p class="hint"><strong>Sticker NFC:</strong> con la app gratuita <em>NFC Tools</em> (Android o iPhone) elige Escribir → Agregar registro → URL y pega este enlace.</p>
            <div class="enlace-botones u-bt u-pt10">
              <button type="button" class="btn tiny ghost" data-enl="regenerar">Cambiar enlace (el anterior deja de funcionar)</button>
              <button type="button" class="btn tiny danger" data-enl="desactivar">Desactivar enlace</button>
            </div>
          </div>
        </div>` : `
        <button type="button" class="btn primary" data-enl="generar">Crear enlace personal</button>`}
    </div>`);
  $('#enlace-cont').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-enl]'); if (!b) return;
    const g = db.vehiculos.find((x) => x.id === vid); if (!g) return;
    switch (b.dataset.enl) {
      case 'generar':
      case 'regenerar':
        if (b.dataset.enl === 'regenerar' && !await confirmar('¿Cambiar el enlace? El enlace, QR o sticker NFC anterior dejará de funcionar y tendrás que entregar uno nuevo.', { si: 'Cambiar enlace', peligro: true })) return;
        g.token = nuevoToken(); g.actualizado = new Date().toISOString();
        await guardar(); toast('Enlace creado'); abrirEnlaceCliente(vid); return;
      case 'desactivar':
        if (!await confirmar('¿Desactivar el enlace? El QR o sticker actual dejará de mostrar el historial.', { si: 'Desactivar', peligro: true })) return;
        delete g.token; g.actualizado = new Date().toISOString();
        await guardar(); toast('Enlace desactivado'); abrirEnlaceCliente(vid); return;
      case 'copiar':
        try { await navigator.clipboard.writeText(urlHistorial(g)); toast('Enlace copiado'); }
        catch { $('#enlace-url').select(); document.execCommand('copy'); toast('Enlace copiado'); }
        return;
      case 'wa': {
        const nombre = (c.nombre || '').split(' ')[0];
        abrirWhatsApp(c.telefono, `Hola${nombre ? ' ' + nombre : ''}, este es el enlace personal para ver el historial de servicios y reparaciones de tu ${v.marca} ${v.modelo} (${v.placa}) en ${CONFIG.taller}:\n${urlHistorial(g)}\n\nGuárdalo; es solo para ti.`);
        return;
      }
      case 'png': {
        await cargarQR();
        const a = document.createElement('a'); a.href = qrPNG(crearQR(urlHistorial(g))); a.download = `QR historial ${v.placa}.png`; a.click();
        return;
      }
      default:
        if (b.dataset.enl.startsWith('st-')) await accionSticker(b.dataset.enl, g, b);
    }
  });
  if (v.token) {
    try { await cargarQR(); const box = $('#qr-box'); if (box) box.innerHTML = `<img src="${qrPNG(crearQR(url), 6, 2)}" alt="Código QR del historial">`; }
    catch (err) { const box = $('#qr-box'); if (box) box.textContent = err.message; }
  }
}

// Vehículo registrado de un presupuesto o reparación: por su vehiculoId o, si se escribió
// a mano, por la placa que aparece en el texto del vehículo ("Toyota Prado · AB123CD").
function vehiculoDeDoc(d) {
  if (d?.vehiculoId && vehiculo(d.vehiculoId)) return d.vehiculoId;
  const norm = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const texto = norm(d?.vehiculo);
  const v = db.vehiculos.filter((x) => norm(x.placa).length >= 5 && texto.includes(norm(x.placa)))
    .sort((a, b) => norm(b.placa).length - norm(a.placa).length)[0];
  return v ? v.id : null;
}
function abrirEnlaceDoc(d, desde) {
  const vid = vehiculoDeDoc(d);
  if (!vid) {
    avisar('Este documento no tiene un vehículo registrado asociado (el cliente se escribió a mano y la placa no coincide con ningún vehículo registrado). Registra el vehículo o asígnalo en el documento con «Buscar cliente» y vuelve a intentarlo.');
    return;
  }
  abrirEnlaceCliente(vid, desde);
}

// ===================== STICKERS QR (impresora térmica, papel 76 × 130 mm) =====================
// Sticker VERTICAL de 48 × 74 mm (logo arriba, QR, texto y placa) impreso GIRADO 90° en el
// papel: ocupa 74 × 48 mm a lo ancho de la etiqueta, 2 por hoja uno debajo del otro. Al
// despegarlo se gira y queda vertical (para el borde de la puerta). Se dibuja a la resolución
// real de la impresora térmica (203 ppp = 8 puntos por mm) y en blanco y negro puro (sin grises).
// Se puede imprimir directo (computadora con el driver) o descargar como imagen.
const HOJA_STICKER = { ancho: 76, alto: 130, anchoSticker: 48, altoSticker: 74, porHoja: 2, ppp: 203 };
const COLA_STICKERS_KEY = 'jacks4wd-cola-stickers';
const AJUSTE_STICKERS_KEY = 'jacks4wd-ajuste-stickers'; // corrección de posición de cada equipo (mm)

function colaStickers() {
  try { const c = JSON.parse(localStorage.getItem(COLA_STICKERS_KEY) || '[]'); return Array.isArray(c) ? c.filter((id) => vehiculo(id)?.token).slice(0, HOJA_STICKER.porHoja) : []; }
  catch { return []; }
}
function guardarColaStickers(c) { try { localStorage.setItem(COLA_STICKERS_KEY, JSON.stringify(c)); } catch { /* sin almacenamiento */ } }
function ajusteStickers() {
  try { const a = JSON.parse(localStorage.getItem(AJUSTE_STICKERS_KEY) || '{}'); return { x: Number(a.x) || 0, y: Number(a.y) || 0 }; }
  catch { return { x: 0, y: 0 }; }
}
function guardarAjusteStickers(a) { try { localStorage.setItem(AJUSTE_STICKERS_KEY, JSON.stringify(a)); } catch { /* sin almacenamiento */ } }

let logoSticker = null;
function cargarLogoSticker() {
  if (logoSticker) return Promise.resolve(logoSticker);
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => { logoSticker = img; res(img); };
    img.onerror = () => rej(new Error('No se pudo cargar el logo.'));
    img.src = 'img/logo.png';
  });
}

// Parte un texto en líneas que quepan en "ancho"
function lineasTexto(ctx, texto, ancho) {
  const out = []; let linea = '';
  texto.split(/\s+/).forEach((p) => {
    const prueba = linea ? linea + ' ' + p : p;
    if (ctx.measureText(prueba).width <= ancho || !linea) linea = prueba; else { out.push(linea); linea = p; }
  });
  if (linea) out.push(linea);
  return out;
}

function dibujarSticker(ctx, mm, ox, oy, v, logo) {
  const w = HOJA_STICKER.anchoSticker * mm; const h = HOJA_STICKER.altoSticker * mm;
  const m = 1.5 * mm; const pad = 2.5 * mm;
  const fuente = '"Segoe UI", Roboto, Arial, sans-serif';
  ctx.fillStyle = '#000'; ctx.strokeStyle = '#000';

  // Borde con esquinas rectas (más fácil de recortar)
  const lb = Math.max(2, Math.round(0.35 * mm));
  ctx.lineWidth = lb;
  ctx.strokeRect(Math.round(ox + m) + lb / 2, Math.round(oy + m) + lb / 2, Math.round(w - 2 * m) - lb, Math.round(h - 2 * m) - lb);

  const cx = ox + m + pad; const cw = w - 2 * (m + pad); const centro = ox + w / 2;
  const top = oy + m + pad; const altoUtil = h - 2 * (m + pad);
  const textoGracias = 'Gracias por tu confianza, escanea el QR con tu dispositivo y accede al historial de servicios y reparaciones.';

  // Tamaños (se reducen un poco solo si no cabe todo)
  for (let k = 1; k >= 0.8; k -= 0.04) {
    const lw = cw * 0.6 * k; const lh = lw * logo.height / logo.width;
    // Sin título: logo, línea, QR, mensaje (más grande) y placa
    const tTxt = 3.0 * mm * k; const tPla = 3.1 * mm * k;
    const s = Math.min(cw, 30 * mm * k);
    ctx.font = `700 ${tTxt}px ${fuente}`; const lTxt = lineasTexto(ctx, textoGracias, cw);
    const g = 1.8 * mm;
    const alto = lh + g + g + s + g + lTxt.length * tTxt * 1.22 + g * 0.8 + tPla * 1.2;
    if (alto > altoUtil && k > 0.81) continue;
    let y = top + Math.max(0, (altoUtil - alto) / 2);
    ctx.drawImage(logo, centro - lw / 2, y, lw, lh); y += lh + g;
    ctx.lineWidth = Math.max(2, 0.3 * mm);
    ctx.beginPath(); ctx.moveTo(cx, y); ctx.lineTo(cx + cw, y); ctx.stroke();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    y += g;
    // QR (módulos en puntos enteros de la impresora para que salga nítido)
    const q = crearQR(urlHistorial(v)); const n = q.getModuleCount();
    const celda = Math.floor(s / n); const lado = celda * n;
    const x0 = Math.round(centro - lado / 2); const y0 = Math.round(y + (s - lado) / 2);
    for (let fila = 0; fila < n; fila++) for (let col = 0; col < n; col++) if (q.isDark(fila, col)) ctx.fillRect(x0 + col * celda, y0 + fila * celda, celda, celda);
    y += s + g;
    ctx.font = `700 ${tTxt}px ${fuente}`;
    lTxt.forEach((l) => { y += tTxt * 0.61; ctx.fillText(l, centro, y); y += tTxt * 0.61; });
    y += g * 0.8;
    ctx.font = `800 ${tPla}px ${fuente}`;
    y += tPla * 0.6; ctx.fillText(v.placa || '', centro, y);
    break;
  }
}

// Convierte el dibujo a blanco y negro puro (la térmica imprime grises como puntos claros)
function blancoYNegro(ctx, w, h) {
  const img = ctx.getImageData(0, 0, w, h); const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const lum = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
    const a = d[i + 3] / 255;
    const negro = lum * a + 255 * (1 - a) < 175;
    d[i] = d[i + 1] = d[i + 2] = negro ? 0 : 255; d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

// Hoja de 76 × 130 mm con 1 o 2 stickers, uno debajo del otro (arriba primero).
// Cada sticker se dibuja vertical (52 × 74 mm) y se coloca girado 90° a lo ancho del papel.
async function lienzoHojaStickers(vids) {
  await cargarQR();
  const logo = await cargarLogoSticker();
  const mm = HOJA_STICKER.ppp / 25.4;
  const c = document.createElement('canvas');
  c.width = Math.round(HOJA_STICKER.ancho * mm); c.height = Math.round(HOJA_STICKER.alto * mm);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  const aj = ajusteStickers();
  const hueco = HOJA_STICKER.alto / HOJA_STICKER.porHoja; // 65 mm por sticker
  const pw = Math.round(HOJA_STICKER.anchoSticker * mm); const ph = Math.round(HOJA_STICKER.altoSticker * mm);
  const lista = vids.slice(0, HOJA_STICKER.porHoja);
  lista.forEach((vid, i) => {
    const v = vehiculo(vid); if (!v?.token) return;
    // Sticker vertical en su propio lienzo
    const p = document.createElement('canvas'); p.width = pw; p.height = ph;
    const pc = p.getContext('2d'); pc.fillStyle = '#fff'; pc.fillRect(0, 0, pw, ph);
    dibujarSticker(pc, mm, 0, 0, v, logo);
    // Girado 90° (la parte de arriba del sticker queda hacia el borde izquierdo del papel)
    const ox = Math.round(((HOJA_STICKER.ancho - HOJA_STICKER.altoSticker) / 2 + aj.x) * mm);
    const oy = Math.round((i * hueco + (hueco - HOJA_STICKER.anchoSticker) / 2 + aj.y) * mm);
    ctx.save(); ctx.translate(ox, oy + pw); ctx.rotate(-Math.PI / 2); ctx.drawImage(p, 0, 0); ctx.restore();
  });
  // Guías de corte punteadas, a 1 mm por fuera del recuadro de cada sticker
  // (horizontales a todo el ancho y verticales a todo el alto: todos los cortes quedan iguales)
  const borde = 1.5; const sep = 1; // borde del recuadro dentro del sticker y separación de la guía (mm)
  ctx.strokeStyle = '#000'; ctx.lineWidth = 2; ctx.setLineDash([Math.round(1.2 * mm), Math.round(1.2 * mm)]);
  const linea = (x1, y1, x2, y2) => { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); };
  const x0 = (HOJA_STICKER.ancho - HOJA_STICKER.altoSticker) / 2 + aj.x;
  const xi = Math.round((x0 + borde - sep) * mm) + 0.5; const xd = Math.round((x0 + HOJA_STICKER.altoSticker - borde + sep) * mm) - 0.5;
  if (lista.length) { linea(xi, 0, xi, c.height); linea(xd, 0, xd, c.height); }
  lista.forEach((vid, i) => {
    const y0 = i * hueco + (hueco - HOJA_STICKER.anchoSticker) / 2 + aj.y;
    const ya = Math.round((y0 + borde - sep) * mm) + 0.5; const yb = Math.round((y0 + HOJA_STICKER.anchoSticker - borde + sep) * mm) - 0.5;
    linea(0, ya, c.width, ya); linea(0, yb, c.width, yb);
  });
  ctx.setLineDash([]);
  blancoYNegro(ctx, c.width, c.height);
  return c;
}

// Imprime la hoja al tamaño exacto de la etiqueta (76 × 130 mm, sin márgenes)
async function imprimirHojaStickers(vids) {
  const c = await lienzoHojaStickers(vids);
  const area = $('#print-area');
  area.innerHTML = `<img class="hoja-stickers" src="${c.toDataURL('image/png')}" alt="">`;
  let estilo = $('#estilo-etiqueta');
  if (!estilo) { estilo = document.createElement('style'); estilo.id = 'estilo-etiqueta'; document.head.appendChild(estilo); }
  estilo.textContent = `@media print { @page { size: ${HOJA_STICKER.ancho}mm ${HOJA_STICKER.alto}mm; margin: 0; } }`;
  const tituloOriginal = document.title;
  document.title = 'Stickers QR ' + vids.map((id) => vehiculo(id)?.placa || '').join(' ');
  return new Promise((listo) => {
    const fin = () => { document.title = tituloOriginal; estilo.textContent = ''; window.removeEventListener('afterprint', fin); setTimeout(listo, 300); };
    window.addEventListener('afterprint', fin);
    const img = area.querySelector('img');
    const imprimir = () => setTimeout(() => window.print(), 50);
    if (!img.complete) img.onload = imprimir; else imprimir();
  });
}

// ===================== STICKERS DEL TALLER (avisos fijos, hoja completa en horizontal) =====================
// Diseño horizontal de 130 × 76 mm (toda la etiqueta) que se imprime girado 90° en el papel de 76 × 130 mm.
// La lista STICKERS_TALLER está al inicio del archivo (Inicio la usa al arrancar).

// Escribe un texto centrado, reduciendo la letra hasta que quepa en "ancho"
function textoAjustado(ctx, texto, x, y, ancho, tam, peso, fuente) {
  let t = tam;
  do { ctx.font = `${peso} ${t}px ${fuente}`; t -= 1; } while (ctx.measureText(texto).width > ancho && t > 8);
  ctx.fillText(texto, x, y);
}

function dibujarStickerTaller(ctx, mm, s, logo) {
  const W = HOJA_STICKER.alto * mm; const H = HOJA_STICKER.ancho * mm; // 130 × 76 mm, horizontal
  const fuente = '"Segoe UI", Roboto, Arial, sans-serif';
  const m = 2 * mm; const pad = 4 * mm; const cw = W - 2 * (m + pad); const cx = W / 2;
  ctx.fillStyle = '#000'; ctx.strokeStyle = '#000';
  const lb = Math.max(3, Math.round(0.5 * mm));
  ctx.lineWidth = lb;
  ctx.strokeRect(m + lb / 2, m + lb / 2, W - 2 * m - lb, H - 2 * m - lb);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  // Logo
  let y = m + pad;
  const lh = 13 * mm; const lw = Math.min(cw * 0.55, lh * logo.width / logo.height);
  const lhReal = lw * logo.height / logo.width;
  ctx.drawImage(logo, cx - lw / 2, y, lw, lhReal);
  y += lhReal + 3 * mm;
  // Línea del aviso
  textoAjustado(ctx, s.linea.toUpperCase(), cx, y + 3 * mm, cw, Math.round(5.4 * mm), 700, fuente);
  y += 7.5 * mm;
  // Franja negra con el aviso principal (texto en blanco)
  const fh = H - m - pad - y; // lo que queda hasta abajo
  ctx.fillRect(m + pad * 0.5, y, W - 2 * m - pad, fh);
  ctx.fillStyle = '#fff';
  textoAjustado(ctx, s.aviso, cx, y + fh * 0.34, cw - 4 * mm, Math.round(10.5 * mm), 900, fuente);
  textoAjustado(ctx, s.plazo, cx, y + fh * 0.74, cw - 4 * mm, Math.round(8.5 * mm), 900, fuente);
  ctx.fillStyle = '#000';
}

async function lienzoStickerTaller(clave) {
  const s = STICKERS_TALLER[clave]; if (!s) throw new Error('Sticker desconocido.');
  const logo = await cargarLogoSticker();
  const mm = HOJA_STICKER.ppp / 25.4;
  // Diseño horizontal
  const d = document.createElement('canvas');
  d.width = Math.round(HOJA_STICKER.alto * mm); d.height = Math.round(HOJA_STICKER.ancho * mm);
  const dc = d.getContext('2d'); dc.fillStyle = '#fff'; dc.fillRect(0, 0, d.width, d.height);
  dibujarStickerTaller(dc, mm, s, logo);
  // Hoja de la impresora (76 × 130 mm) con el diseño girado 90°
  const c = document.createElement('canvas');
  c.width = Math.round(HOJA_STICKER.ancho * mm); c.height = Math.round(HOJA_STICKER.alto * mm);
  const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  const aj = ajusteStickers();
  ctx.save(); ctx.translate(Math.round(aj.x * mm), Math.round(aj.y * mm) + c.height); ctx.rotate(-Math.PI / 2); ctx.drawImage(d, 0, 0); ctx.restore();
  blancoYNegro(ctx, c.width, c.height);
  return c;
}

async function imprimirStickerTaller(clave) {
  const c = await lienzoStickerTaller(clave);
  const area = $('#print-area');
  area.innerHTML = `<img class="hoja-stickers" src="${c.toDataURL('image/png')}" alt="">`;
  let estilo = $('#estilo-etiqueta');
  if (!estilo) { estilo = document.createElement('style'); estilo.id = 'estilo-etiqueta'; document.head.appendChild(estilo); }
  estilo.textContent = `@media print { @page { size: ${HOJA_STICKER.ancho}mm ${HOJA_STICKER.alto}mm; margin: 0; } }`;
  const tituloOriginal = document.title;
  document.title = 'Sticker ' + STICKERS_TALLER[clave].nombre;
  return new Promise((listo) => {
    const fin = () => { document.title = tituloOriginal; estilo.textContent = ''; window.removeEventListener('afterprint', fin); setTimeout(listo, 300); };
    window.addEventListener('afterprint', fin);
    const img = area.querySelector('img');
    const imprimir = () => setTimeout(() => window.print(), 50);
    if (!img.complete) img.onload = imprimir; else imprimir();
  });
}

async function descargarStickerTaller(clave) {
  const c = await lienzoStickerTaller(clave);
  const a = document.createElement('a');
  a.href = c.toDataURL('image/png');
  a.download = `Sticker ${STICKERS_TALLER[clave].nombre}.png`;
  a.click();
}

async function descargarHojaStickers(vids) {
  const c = await lienzoHojaStickers(vids);
  const a = document.createElement('a');
  a.href = c.toDataURL('image/png');
  a.download = `Stickers QR ${vids.map((id) => vehiculo(id)?.placa || '').join(' ')}.png`;
  a.click();
}

// Bloque de la ventana "Enlace / QR": imprimir este sticker o juntarlo con otro en la misma hoja
function bloqueStickersHTML(v) {
  const cola = colaStickers();
  const enCola = cola.includes(v.id);
  const aj = ajusteStickers();
  const fmt = (n) => (n > 0 ? '+' : '') + n.toFixed(1).replace('.', ',');
  return `<div class="sticker-opciones">
    <strong>Sticker para el vehículo</strong> <small class="hint">(4,8 × 7,4 cm, se imprime girado: despégalo y gíralo · papel de 7,6 × 13 cm, hasta 2 por hoja)</small>
    <div class="enlace-botones">
      <button type="button" class="btn small primary" data-enl="st-imprimir">Imprimir solo este</button>
      ${enCola ? '<button type="button" class="btn small ghost" data-enl="st-quitar">Quitar de la cola</button>'
        : `<button type="button" class="btn small ghost" data-enl="st-cola" ${cola.length >= HOJA_STICKER.porHoja ? 'disabled' : ''}>Agregar a la cola (${cola.length}/${HOJA_STICKER.porHoja})</button>`}
      <button type="button" class="btn small ghost" data-enl="st-descargar">Descargar imagen</button>
    </div>
    ${cola.length ? `<div class="cola-stickers">
      <span>En cola: ${cola.map((id) => { const x = vehiculo(id); return `<b>${esc(x.marca)} ${esc(x.modelo)} · ${esc(x.placa)}</b>`; }).join(' y ')}</span>
      <span class="enlace-botones u-m0">
        <button type="button" class="btn tiny primary" data-enl="st-imprimir-cola">Imprimir cola (${cola.length})</button>
        <button type="button" class="btn tiny ghost" data-enl="st-descargar-cola">Descargar cola</button>
        <button type="button" class="btn tiny ghost" data-enl="st-vaciar">Vaciar</button>
      </span>
    </div>` : ''}
    <div class="ajuste-sticker">
      <span>Ajuste de posición <small class="hint">(si sale corrido; se guarda en este equipo)</small></span>
      <span>Horizontal:
        <button type="button" class="btn tiny ghost" data-enl="st-aj-x" data-d="-0.5" title="Mover a la izquierda">◀</button>
        <b>${fmt(aj.x)} mm</b>
        <button type="button" class="btn tiny ghost" data-enl="st-aj-x" data-d="0.5" title="Mover a la derecha">▶</button></span>
      <span>Vertical:
        <button type="button" class="btn tiny ghost" data-enl="st-aj-y" data-d="-0.5" title="Mover hacia arriba">▲</button>
        <b>${fmt(aj.y)} mm</b>
        <button type="button" class="btn tiny ghost" data-enl="st-aj-y" data-d="0.5" title="Mover hacia abajo">▼</button></span>
      ${aj.x || aj.y ? '<button type="button" class="btn tiny ghost" data-enl="st-aj-0">Restablecer</button>' : ''}
    </div>
    <p class="hint u-m-t6">En la computadora se imprime directo (elige la impresora térmica, tamaño 76 × 130 mm y márgenes "Ninguno"). En tablet o teléfono usa <em>Descargar imagen</em> e imprímela desde la app de la impresora.</p>
  </div>`;
}

async function accionSticker(accion, v, boton) {
  let cola = colaStickers();
  try {
    switch (accion) {
      case 'st-imprimir': await imprimirHojaStickers([v.id]); return;
      case 'st-descargar': await descargarHojaStickers([v.id]); return;
      case 'st-cola':
        if (!cola.includes(v.id)) cola.push(v.id);
        guardarColaStickers(cola.slice(0, HOJA_STICKER.porHoja));
        toast(cola.length >= HOJA_STICKER.porHoja ? 'Cola completa: ya puedes imprimir los 2 stickers en una hoja' : 'Agregado a la cola. Abre otro vehículo para completar la hoja.');
        break;
      case 'st-quitar': guardarColaStickers(cola.filter((id) => id !== v.id)); break;
      case 'st-vaciar': guardarColaStickers([]); break;
      case 'st-imprimir-cola':
        await imprimirHojaStickers(cola);
        if (await confirmar('¿Los stickers se imprimieron bien? Si es así, se vacía la cola.', { titulo: 'Cola de stickers', si: 'Sí, vaciar la cola', no: 'No, mantenerla' })) guardarColaStickers([]);
        break;
      case 'st-descargar-cola': await descargarHojaStickers(cola); break;
      case 'st-aj-x':
      case 'st-aj-y': {
        const aj = ajusteStickers(); const eje = accion === 'st-aj-x' ? 'x' : 'y';
        aj[eje] = Math.max(-10, Math.min(10, Math.round((aj[eje] + Number(boton?.dataset.d || 0)) * 10) / 10));
        guardarAjusteStickers(aj); break;
      }
      case 'st-aj-0': guardarAjusteStickers({ x: 0, y: 0 }); break;
      default: return;
    }
  } catch (err) { avisar(err.message || 'No se pudo preparar el sticker.'); return; }
  const box = $('#sticker-box'); if (box) box.innerHTML = bloqueStickersHTML(v);
}

// ===================== DOCUMENTOS IGUALES EN TODOS LOS EQUIPOS =====================
// El presupuesto y la reparación miden siempre 900 px (como en la computadora). En pantallas
// más angostas (tablet, teléfono) se reducen a escala para verse completos e idénticos;
// por debajo de 60 % se quedan en 60 % y se desplazan de lado.
const ANCHO_DOC = 900;
function ajustarEscalaDocs() {
  ['#pres-editor', '#rep-editor', '#nota-editor'].forEach((sel) => {
    const cont = $(sel); const doc = cont && cont.querySelector('.doc-editor');
    if (!doc || !cont.clientWidth) return;
    const z = Math.max(0.6, Math.min(1, cont.clientWidth / ANCHO_DOC));
    doc.style.zoom = z < 0.999 ? String(Math.floor(z * 1000) / 1000) : '';
  });
}
(() => {
  const obs = new MutationObserver(() => requestAnimationFrame(ajustarEscalaDocs));
  ['#pres-editor', '#rep-editor', '#tab-notas'].forEach((sel) => { const el = $(sel); if (el) obs.observe(el, { childList: true, attributes: true, attributeFilter: ['hidden'] }); });
  if (window.ResizeObserver) { const ro = new ResizeObserver(() => ajustarEscalaDocs()); ['#pres-editor', '#rep-editor', '#tab-notas'].forEach((sel) => { const el = $(sel); if (el) ro.observe(el); }); }
  window.addEventListener('resize', ajustarEscalaDocs);
})();
