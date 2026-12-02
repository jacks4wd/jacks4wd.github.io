/* Jacks4WD – Menú de secciones
 * Computadora (≥ 1024 px): menú lateral fijo a la izquierda; ☰ lo pliega o lo vuelve a mostrar
 * (se recuerda en este equipo). Teléfono y tablet: la misma lista se abre como cajón desde ☰.
 * La sesión, WhatsApp y los ajustes viven siempre al pie del menú.
 */
(function () {
  const mq = window.matchMedia('(max-width: 1023px)');
  const nav = document.getElementById('menu-secciones');
  const btn = document.getElementById('btn-menu');
  const velo = document.getElementById('menu-velo');
  const pie = document.getElementById('menu-pie');
  const storage = document.querySelector('.storage');
  if (!nav || !btn || !velo || !storage) return;
  let volverA = null;
  const PLEGADO_KEY = 'jacks4wd-menu-plegado';
  const plegado = () => { try { return localStorage.getItem(PLEGADO_KEY) === '1'; } catch { return false; } };

  const abierto = () => document.body.classList.contains('menu-abierto');
  function abrir() {
    volverA = document.activeElement;
    velo.hidden = false;
    nav.inert = false;
    document.body.classList.add('menu-abierto');
    btn.setAttribute('aria-expanded', 'true');
    (nav.querySelector('.tab.active') || nav.querySelector('.tab'))?.focus({ preventScroll: true });
  }
  function cerrar(devolverFoco = true) {
    if (!abierto()) return;
    document.body.classList.remove('menu-abierto');
    btn.setAttribute('aria-expanded', 'false');
    if (mq.matches) nav.inert = true;
    setTimeout(() => { if (!abierto()) velo.hidden = true; }, 260);
    if (devolverFoco && volverA && document.contains(volverA)) volverA.focus({ preventScroll: true });
  }
  // Computadora: plegar / mostrar el menú lateral
  function aplicarPlegado(v) {
    document.body.classList.toggle('menu-colapsado', v);
    if (!mq.matches) { nav.inert = v; btn.setAttribute('aria-expanded', String(!v)); }
    btn.setAttribute('aria-label', v || mq.matches ? 'Mostrar menú de secciones' : 'Ocultar menú de secciones');
  }

  function acomodar() {
    if (storage.parentElement !== pie) pie.appendChild(storage);
    if (mq.matches) {
      document.body.classList.remove('menu-colapsado');
      btn.setAttribute('aria-label', 'Abrir menú de secciones');
      if (!abierto()) { nav.inert = true; btn.setAttribute('aria-expanded', 'false'); }
    } else {
      cerrar(false);
      velo.hidden = true;
      aplicarPlegado(plegado());
    }
  }

  btn.addEventListener('click', () => {
    if (mq.matches) { abierto() ? cerrar() : abrir(); return; }
    const v = !document.body.classList.contains('menu-colapsado');
    try { localStorage.setItem(PLEGADO_KEY, v ? '1' : '0'); } catch { /* sin almacenamiento */ }
    aplicarPlegado(v);
  });
  velo.addEventListener('click', () => cerrar());
  document.getElementById('btn-menu-cerrar')?.addEventListener('click', () => cerrar());
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && abierto()) cerrar(); });
  // Elegir una sección o un ajuste cierra el cajón (el selector de WhatsApp no)
  nav.addEventListener('click', (e) => {
    if (e.target.closest('.tab')) { cerrar(false); window.scrollTo(0, 0); return; }
    if (e.target.closest('.menu-pie button, .menu-pie label.btn')) cerrar(false);
  });
  // Mantener el foco dentro del cajón abierto
  nav.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || !abierto()) return;
    const foc = [...nav.querySelectorAll('button, select, input, [tabindex]:not([tabindex="-1"])')].filter((el) => el.offsetParent !== null && !el.disabled);
    if (!foc.length) return;
    const [pri, ult] = [foc[0], foc[foc.length - 1]];
    if (e.shiftKey && document.activeElement === pri) { e.preventDefault(); ult.focus(); }
    else if (!e.shiftKey && document.activeElement === ult) { e.preventDefault(); pri.focus(); }
  });

  // Nombre de la sección abierta junto al logo, y punto rojo en ☰ si hay avisos
  const seccion = document.getElementById('seccion-actual');
  const aviso = document.getElementById('menu-aviso');
  function actualizar() {
    const act = nav.querySelector('.tab.active .tab-txt');
    if (seccion && act) seccion.textContent = act.textContent;
    if (aviso) aviso.hidden = ![...nav.querySelectorAll('.tab .badge')].some((b) => !b.hidden && getComputedStyle(b.closest('.tab')).display !== 'none');
  }
  new MutationObserver(actualizar).observe(nav, { subtree: true, attributes: true, attributeFilter: ['class', 'hidden'], childList: true, characterData: true });

  // Accesos rápidos de la barra superior
  document.querySelector('.accesos')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-rapido]'); if (!b) return;
    const ir = (tab, boton) => {
      document.querySelector(`.tab[data-tab="${tab}"]`)?.click();
      setTimeout(() => document.getElementById(boton)?.click(), 0);
    };
    if (b.dataset.rapido === 'servicio') ir('servicios', 'btn-nuevo-sv');
    if (b.dataset.rapido === 'presupuesto') ir('presupuestos', 'btn-nuevo-pres');
  });

  // Al cruzar de computadora a tablet (o al girar la tablet) se acomoda sin animación
  const alCambiar = () => {
    document.body.classList.add('sin-transicion');
    acomodar();
    // Termina al instante cualquier animación del menú que haya disparado el cambio de tamaño
    [nav, document.querySelector('main'), velo].forEach((el) => el?.getAnimations?.().forEach((a) => a.finish()));
    requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.remove('sin-transicion')));
  };
  mq.addEventListener ? mq.addEventListener('change', alCambiar) : mq.addListener(alCambiar);
  acomodar();
  actualizar();
})();

/* Listados en teléfono: cada fila se muestra como tarjeta. Aquí se anota en cada celda el
 * nombre de su columna (data-label); el CSS decide cuándo se ve como tarjeta (≤ 767 px).
 * No toca las tablas de edición (con campos) ni los documentos (presupuesto, nota, etc.). */
(function () {
  const main = document.querySelector('main'); if (!main) return;
  const movil = window.matchMedia('(max-width: 767px)');
  // Solo se vigilan las secciones y el diálogo (no los avisos ni el menú)
  const zonas = [main, document.getElementById('modal')].filter(Boolean);
  function etiquetar() {
    zonas.flatMap((z) => [...z.querySelectorAll('.table-wrap > table')]).forEach((t) => {
      if (t.closest('.doc, .doc-editor, .doc-print') || t.querySelector('tbody input, tbody textarea, tbody select')) { t.classList.remove('tabla-tarjetas'); return; }
      const ths = [...t.querySelectorAll('thead th')].map((th) => th.textContent.trim());
      if (ths.length < 3) return;
      t.classList.add('tabla-tarjetas');
      t.querySelectorAll('tbody tr, tfoot tr').forEach((tr) => {
        let col = 0;
        [...tr.children].forEach((td, i) => {
          const lbl = td.colSpan > 1 ? '' : (ths[col] || '');
          if (td.dataset.label !== lbl) td.dataset.label = lbl;
          td.classList.toggle('td-titulo', i === 0 && tr.parentElement.tagName === 'TBODY' && tr.children.length > 1);
          // Una celda sin título de columna y con botones es la de acciones
          td.classList.toggle('td-acciones', !lbl.replace(/acciones/i, '') && !!td.querySelector('button, a.btn'));
          col += td.colSpan || 1;
          // El contenido va en un solo bloque (así los <br> y los textos pequeños no se reparten
          // como columnas); un texto largo se pone debajo de su etiqueta
          if (movil.matches && td.tagName === 'TD' && !td.classList.contains('td-acciones') && td.childNodes.length > 1 && !(td.children.length === 1 && td.firstElementChild.classList.contains('td-val'))) {
            const val = document.createElement('div'); val.className = 'td-val';
            while (td.firstChild) val.appendChild(td.firstChild);
            td.appendChild(val);
          }
          td.classList.toggle('td-largo', td.textContent.trim().length > 30 && !td.classList.contains('td-titulo') && !td.classList.contains('td-acciones'));
        });
      });
    });
  }
  let pendiente = false;
  const programar = () => { if (pendiente) return; pendiente = true; requestAnimationFrame(() => { pendiente = false; etiquetar(); }); };
  const obs = new MutationObserver(programar);
  zonas.forEach((z) => obs.observe(z, { childList: true, subtree: true }));
  movil.addEventListener?.("change", etiquetar);
  etiquetar();
})();
