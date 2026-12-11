// App del celular: salidas y movimientos por finca, en vivo desde Fenix.
// En la nube lee Supabase con usuario y clave; sin config.js lee el sincronizador de esta PC (modo prueba).
const CFG = window.MOVIL || {};
const NUBE = !!CFG.url && !(location.hostname === 'localhost' && new URLSearchParams(location.search).has('local'));   // ?local=1 en esta PC: prueba con el sincronizador
const AGENTE = 'http://localhost:8741';
const OTRAS = new Set(['BC', 'BD', 'BDAN', 'PRINC']);            // bodegas que no son hacienda
const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const PASTEL = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
const DOMINIO = '@fincas.viesfrut.net';                     // el usuario se escribe sin correo; Supabase lo necesita con esta forma
const correo = u => (u = u.trim().toLowerCase(), u.includes('@') ? u : u.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, '.') + DOMINIO);
const usuario = e => String(e || '').replace(DOMINIO, '').replace(/\./g, ' ').toUpperCase();
const EMPRESAS = [['VIESFRUT', 'Viesfrut'], ['FRUTESCA', 'Frutesca']];

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n2 = v => Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const n0 = v => Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: 0 });
const iso = d => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const fch = v => v ? String(v).slice(0, 10).split('-').reverse().join('/') : '';
const hora = v => v && String(v).includes('T') ? String(v).slice(11, 16) : '';
const limpia = v => String(v ?? '').trim().replace(/\.+$/, '');
const sinSigno = s => String(s || '').replace(/^[+-]\s*/, '');
const qs = o => Object.entries(o).filter(([, v]) => v != null && v !== '').map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');

// ---------- calendario bananero: semanas lunes a domingo, 1 a 52/53 ----------
function semanaBananera(fecha) {
  const [y, m, d] = fecha.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  const anio = t.getUTCFullYear();
  return { anio, sem: Math.ceil(((t - Date.UTC(anio, 0, 1)) / 864e5 + 1) / 7) };
}
function lunesSemana1(anio) { const t = new Date(Date.UTC(anio, 0, 4)); t.setUTCDate(t.getUTCDate() + 1 - (t.getUTCDay() || 7)); return t; }
const semanasDe = a => semanaBananera(`${a}-12-28`).sem;

// ---------- sesión (Supabase) ----------
let sesion = JSON.parse(localStorage.fincasSesion || 'null');
async function auth(tipo, cuerpo) {
  const r = await fetch(`${CFG.url}/auth/v1/token?grant_type=${tipo}`, { method: 'POST', headers: { apikey: CFG.clave_publica, 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(r.status === 400 ? 'Usuario o contraseña incorrectos' : (j.error_description || j.msg || 'No se pudo entrar'));
  sesion = { token: j.access_token, refresco: j.refresh_token, vence: Date.now() + (j.expires_in - 60) * 1000, email: j.user?.email };
  localStorage.fincasSesion = JSON.stringify(sesion);
}
async function token() {
  if (sesion && Date.now() > sesion.vence) {
    try { await auth('refresh_token', { refresh_token: sesion.refresco }); } catch { salir(); throw new Error('La sesión venció'); }
  }
  return sesion?.token;
}
function salir() { sesion = null; localStorage.removeItem('fincasSesion'); pantallaLogin(); }
async function nube(ruta, cuerpo, metodo = cuerpo ? 'POST' : 'GET', rango) {
  const r = await fetch(`${CFG.url}/rest/v1/${ruta}`, { method: metodo, headers: { apikey: CFG.clave_publica, Authorization: 'Bearer ' + await token(), 'Content-Type': 'application/json', ...(rango ? { Range: rango } : {}) }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
  if (r.status === 401) { salir(); throw new Error('Vuelve a entrar'); }
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.message || 'No se pudo leer (' + r.status + ')'); }
  return r.json();
}
const agente = async ruta => { const r = await fetch(AGENTE + ruta, { cache: 'no-store' }); if (!r.ok) throw new Error('Sincronizador ' + r.status); return r.json(); };

// ---------- datos: la misma forma venga de la nube o del sincronizador ----------
const dicCache = {};
const datos = {
  // [{clave, tipo, ing, egr, n}], nombres {clave: nombre}, tipos {tipo: descripción}
  async resumen(emp, fuente, desde, hasta) {
    if (NUBE) {
      const [filas, dic] = await Promise.all([
        nube('rpc/mv_resumen', { p_emp: emp, p_fuente: fuente, p_desde: desde, p_hasta: hasta }),
        nube(`mv_dicc?select=tabla,k,v&emp=eq.${emp}&tabla=in.(${fuente === 'inv' ? 'bod,tinv' : 'cen1,cen3'})`),
      ]);
      const nombres = {}, tipos = {};
      dic.forEach(d => ((d.tabla === 'bod' || d.tabla === 'cen1') ? nombres : tipos)[d.k] = d.v);
      return { filas: filas.map(f => ({ ...f, ing: +f.ing, egr: +f.egr, n: +f.n })), nombres, tipos };
    }
    const r = await agente('/api/movhac?' + qs({ emp, fuente, grupo: 'mes', desde, hasta }));
    const m = new Map();
    for (const [, c, t, i, e, n] of r.filas) { const k = c + '|' + t, a = m.get(k) || { clave: c, tipo: t, ing: 0, egr: 0, n: 0 }; a.ing += i; a.egr += e; a.n += n; m.set(k, a); }
    return { filas: [...m.values()], nombres: r.nombres, tipos: r.tipos };
  },
  // {total, filas: [{fecha, clave, tipo, ing, egr, d}]}
  async detalle(emp, fuente, desde, hasta, o) {
    if (NUBE) {
      const cuerpo = { p_emp: emp, p_fuente: fuente, p_desde: desde, p_hasta: hasta, p_clave: o.clave || null,
        p_tipos: o.tipos.length ? o.tipos : null, p_excluir: o.excluir.length ? o.excluir : null, p_sin_tipos: o.sinTipos.length ? o.sinTipos : null, p_limite: o.limite };
      const r = [];                                    // la nube entrega de a 1000 filas: se piden por partes
      for (let i = 0; i < o.limite; i += 1000) {
        const parte = await nube('rpc/mv_detalle', cuerpo, 'POST', `${i}-${Math.min(i + 999, o.limite - 1)}`);
        r.push(...parte);
        if (parte.length < 1000) break;
      }
      return { total: r[0]?.total || 0, filas: r.map(x => ({ ...x, ing: +x.ing, egr: +x.egr })) };
    }
    const k = emp + fuente;
    if (!dicCache[k]) {
      const un = (tabla, a, b) => agente('/api/dicc?' + qs({ emp, tabla, k: a, v: b })).catch(() => ({}));
      dicCache[k] = fuente === 'inv'
        ? Promise.all([un('articulos', 'codart', 'nomart'), un('proveedores', 'codprov', 'nomcli'), un('clientes', 'codcli', 'nomcli')]).then(([art, prov, cli]) => ({ art, prov, cli }))
        : Promise.all([un('ctacon', 'codcta', 'nomcta'), un('enccon', 'codasi', 'user_id')]).then(([cta, usr]) => ({ cta, usr }));
    }
    const [r, dic] = await Promise.all([agente('/api/movdet?' + qs({ emp, fuente, grupo: 'dia', desde, hasta, clave: o.clave,
      tipos: o.tipos.join(','), excluir: o.excluir.join(','), sin_tipos: o.sinTipos.join(','), limite: o.limite })), dicCache[k]]);
    return { total: r.total, filas: r.filas.map(d => {
      if (fuente === 'inv') { d._art = dic.art[limpia(d.codart)]; d._prov = dic.prov[limpia(d.prov_cli)] || dic.cli[limpia(d.prov_cli)]; }
      else { d._cta = dic.cta[limpia(d.codcta)]; d.user_id = dic.usr[limpia(d.codasi)]; }
      return { fecha: d.fecha_mov || d.fecasi, clave: fuente === 'inv' ? limpia(d.codalmacen) : String(d.cod_orden).slice(0, 3), tipo: fuente === 'inv' ? limpia(d.tipinv) : String(d.cod_orden).slice(8, 11), ing: d._ing, egr: d._egr, d };
    }) };
  },
  async actualizado(emp) {
    if (NUBE) { const r = await nube(`mv_estado?select=actualizado&emp=eq.${emp}`); return r[0]?.actualizado; }
    return (await agente('/api/estado')).ultima;
  },
};

// ---------- estado de la pantalla ----------
const hoy = iso(new Date()), sh = semanaBananera(hoy);
const f = { emp: localStorage.fincasEmp || 'VIESFRUT', fuente: 'inv', modo: 'semana', anio: sh.anio, sem: sh.sem, mes: hoy.slice(0, 7), dia: hoy,
            hacienda: '', tipos: new Set(), transf: true, otras: true, pastel: 'egr', buscar: '', limite: 1000, letra: +(localStorage.fincasLetra || 12),
            vista: localStorage.fincasVista || (innerWidth < 760 ? 'lista' : 'tabla') };
let esAdmin = false, res = null, kx = null, pedido = 0, avisoInstalar = null;
const inv = () => f.fuente === 'inv';

function rango() {
  if (f.modo === 'semana') {
    const l = lunesSemana1(f.anio); l.setUTCDate(l.getUTCDate() + 7 * (f.sem - 1));
    const d = l.toISOString().slice(0, 10); l.setUTCDate(l.getUTCDate() + 6);
    return [d, l.toISOString().slice(0, 10)];
  }
  if (f.modo === 'mes') { const [a, m] = f.mes.split('-').map(Number); return [`${f.mes}-01`, new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10)]; }
  return [f.dia, f.dia];
}
const otra = c => OTRAS.has(c) || !res.nombres[c];
const nombre = c => { const n = res?.nombres[c] || ''; if (!n) return c ? (inv() ? `Bodega ${c}` : c) : ''; const m = n.replace(/^BODEGA\s+/i, ''); return /^(CENTRAL|PRINCIPAL|DE |GENERAL)/i.test(m) ? n : m; };
const nomTipo = t => `${t} ${sinSigno(res.tipos[t])}`.trim();
const baseOk = r => !inv() || ((f.otras || f.hacienda || !otra(r.clave)) && (f.transf || (r.tipo !== 'ET' && r.tipo !== 'ST')));

// ---------- instalar en el celular ----------
const UA = navigator.userAgent;
const esIOS = /iPhone|iPad|iPod/i.test(UA) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const esAndroid = /Android/i.test(UA);
const enApp = () => matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: minimal-ui)').matches || navigator.standalone === true;
const navInterno = /FBAN|FBAV|FB_IAB|Instagram|Line\/|WhatsApp|MicroMessenger|TikTok|Snapchat|; wv\)/i.test(UA);
const nomNav = () => /SamsungBrowser/i.test(UA) ? 'Samsung Internet' : /EdgA|EdgiOS/i.test(UA) ? 'Edge' : /Firefox|FxiOS/i.test(UA) ? 'Firefox'
  : /CriOS/i.test(UA) ? 'Chrome' : esIOS ? 'Safari' : 'Chrome';

function hoja(html) {
  const h = document.createElement('div'); h.className = 'hoja';
  h.innerHTML = `<div><div class="asa"></div>${html}</div>`;
  document.body.append(h);
  h.addEventListener('click', ev => { if (ev.target === h) h.remove(); });
  return h;
}

async function instalar() {
  if (avisoInstalar) {
    avisoInstalar.prompt(); const r = await avisoInstalar.userChoice; avisoInstalar = null;
    if (r.outcome === 'accepted') document.querySelector('.aviso')?.remove();
    return;
  }
  guiaInstalar();
}
function botonesInstalar() { document.querySelectorAll('.aviso .bt').forEach(b => b.textContent = avisoInstalar ? 'Instalar' : 'Cómo'); }

function guiaInstalar() {
  const link = location.origin + location.pathname;
  let cuerpo;
  if (enApp()) cuerpo = `<p>✅ Ya estás usando la app instalada.</p>`;
  else if (navInterno) cuerpo = `<div class="caja-aviso">Abriste el link dentro de otra aplicación (por ejemplo WhatsApp). Desde ahí no se puede instalar.</div>
      <ol class="pasos"><li>Toca <b>Copiar link</b>.</li><li>Abre <b>${esIOS ? 'Safari' : 'Chrome'}</b> y pega el link en la barra de direcciones.</li><li>Vuelve a tocar <b>Instalar app</b> desde allí.</li></ol>
      <button class="btn copiar">Copiar link</button>`;
  else if (esIOS) cuerpo = `${nomNav() !== 'Safari' ? `<div class="caja-aviso">En iPhone conviene instalarla desde <b>Safari</b>.</div>` : ''}
      <ol class="pasos"><li>Toca el botón <b>Compartir</b> <span class="ico">⬆︎</span> (abajo en el centro, o arriba a la derecha en iPad).</li>
      <li>Baja y toca <b>Agregar a inicio</b> <span class="ico">＋</span>.</li><li>Toca <b>Agregar</b>. Aparece el ícono <b>Fincas</b> en tu pantalla.</li></ol>`;
  else if (avisoInstalar) cuerpo = `<p>Tu celular permite instalarla directo:</p><button class="btn instalar-ya">Instalar app</button>`;
  else if (/SamsungBrowser/i.test(UA)) cuerpo = `<ol class="pasos"><li>Toca el menú <span class="ico">≡</span> (abajo a la derecha).</li>
      <li>Toca <b>Agregar página a</b> › <b>Pantalla de inicio</b>.</li><li>Si pregunta, elige <b>Instalar</b>.</li></ol>`;
  else cuerpo = `<ol class="pasos"><li>Toca el menú <span class="ico">⋮</span> (arriba a la derecha de ${nomNav()}).</li>
      <li>Toca <b>Instalar aplicación</b>. Si solo ves <b>Agregar a la pantalla principal</b>, tócalo y elige <b>Instalar</b>.</li>
      <li>Confirma. Aparece el ícono <b>Fincas</b> con tus aplicaciones.</li></ol>
      ${esAndroid ? '' : '<p class="nota">En la computadora: icono de instalar <span class="ico">⊕</span> a la derecha de la barra de direcciones.</p>'}`;
  if (esAndroid && !enApp()) cuerpo += `<div style="margin-top:14px;padding-top:14px;border-top:1px solid #eef1f5">
      <b>¿Prefieres el archivo APK?</b><p class="nota" style="margin:4px 0 10px">Se descarga e instala como cualquier aplicación. El celular pedirá una vez permitir “instalar apps desconocidas”.</p>
      <a class="btn" href="fincas.apk" download="Fincas.apk" style="display:flex;align-items:center;justify-content:center;text-decoration:none">⬇ Descargar APK para Android</a></div>`;
  const h = hoja(`<h3>📲 Instalar en el celular</h3>${cuerpo}<div style="height:10px"></div><button class="btn2 cerrar" style="width:100%">Cerrar</button>`);
  h.querySelector('.cerrar').onclick = () => h.remove();
  h.querySelector('.copiar')?.addEventListener('click', async ev => {
    try { await navigator.clipboard.writeText(link); ev.target.textContent = '✓ Link copiado'; } catch { prompt('Copia este link:', link); }
  });
  h.querySelector('.instalar-ya')?.addEventListener('click', async () => {
    avisoInstalar.prompt(); const r = await avisoInstalar.userChoice; avisoInstalar = null; h.remove();
    if (r.outcome === 'accepted') document.querySelector('.aviso')?.remove();
  });
}

// ---------- login ----------
function pantallaLogin(msg = '') {
  $('#app').innerHTML = `<div class="login"><div class="caja"><img src="icono-192.png" alt="">
      <h2>Salidas por finca</h2><div class="sub">Viesfrut · Frutesca · datos en vivo de Fenix</div>
      <form><input type="text" name="u" placeholder="Usuario" autocomplete="username" autocapitalize="characters" spellcheck="false" required>
      <input type="password" name="c" placeholder="Contraseña" autocomplete="current-password" required>
      <button type="submit" class="btn">Entrar</button><div class="error">${esc(msg)}</div></form>
      ${enApp() ? '' : '<div class="ayuda"><button class="lnk instalar">📲 Instalar en el celular</button></div>'}</div>
      <div class="pie2">Solo lectura · la información se graba en Fenix</div></div>`;
  $('.instalar')?.addEventListener('click', instalar);
  $('form').onsubmit = async ev => {
    ev.preventDefault();
    const b = ev.target.querySelector('button'); b.disabled = true; b.textContent = 'Entrando…';
    try { await auth('password', { email: correo(ev.target.u.value), password: ev.target.c.value }); iniciar(); }
    catch (e) { pantallaLogin(e.message); }
  };
}

// ---------- pastel 3D ----------
function oscurecer(hex, k) { const n = parseInt(hex.slice(1), 16), c = s => Math.round(((n >> s) & 255) * k); return `rgb(${c(16)},${c(8)},${c(0)})`; }
function pastel3D(partes) {
  const total = partes.reduce((s, p) => s + p.v, 0);
  if (total <= 0) return '<div class="cargando">Sin datos</div>';
  const cx = 130, cy = 70, rx = 118, ry = 58, P = 18;
  const pt = (t, dy = 0) => `${(cx + rx * Math.cos(t)).toFixed(2)},${(cy + ry * Math.sin(t) + dy).toFixed(2)}`;
  let a = -Math.PI / 2, lados = '', tapas = '';
  partes.forEach((p, i) => {
    const a0 = a, a1 = a + 2 * Math.PI * p.v / total; a = a1;
    for (const k of [0, 2 * Math.PI, -2 * Math.PI]) {
      const s0 = Math.max(a0, k), s1 = Math.min(a1, k + Math.PI);
      if (s1 > s0 + 1e-4) { const g = s1 - s0 > Math.PI ? 1 : 0; lados += `<path d="M${pt(s0)} A${rx},${ry} 0 ${g} 1 ${pt(s1)} L${pt(s1, P)} A${rx},${ry} 0 ${g} 0 ${pt(s0, P)} Z" fill="${oscurecer(p.color, .72)}" data-i="${i}"/>`; }
    }
    tapas += a1 - a0 >= 2 * Math.PI - 1e-6 ? `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${p.color}" data-i="${i}"/>`
      : `<path d="M${cx},${cy} L${pt(a0)} A${rx},${ry} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${pt(a1)} Z" fill="${p.color}" stroke="#fff" stroke-width="1.5" data-i="${i}"/>`;
  });
  return `<svg viewBox="0 0 260 ${cy + ry + P + 8}" class="pie"><ellipse cx="${cx}" cy="${cy + P + 4}" rx="${rx}" ry="${ry}" fill="rgba(0,0,0,.1)"/>${lados}${tapas}
    <ellipse cx="${cx - 30}" cy="${cy - 20}" rx="${rx * .45}" ry="${ry * .3}" fill="rgba(255,255,255,.18)" pointer-events="none"/></svg>`;
}

// ---------- pantalla principal ----------
async function iniciar() {
  if (NUBE && !sesion) return pantallaLogin();
  if (NUBE) {
    try { if (!(await nube('rpc/mv_autorizado', {}))) { const e = sesion.email; salir(); return pantallaLogin(`El usuario ${usuario(e)} no tiene permiso para ver esta app. Pide que lo agreguen.`); } }
    catch (e) { return pantallaLogin(e.message); }
    esAdmin = await nube('rpc/mv_soy_admin', {}).catch(() => false);
  }
  const verAviso = !enApp() && Date.now() > +(localStorage.fincasAvisoHasta || 0);
  $('#app').innerHTML = `<header class="barra"><img src="icono-192.png" alt="">
      <div class="tt"><h1>Salidas por finca</h1><span class="act">Conectando…</span></div>
      <select class="emp" aria-label="Empresa">${EMPRESAS.map(([k, t]) => `<option value="${k}" ${k === f.emp ? 'selected' : ''}>${t}</option>`).join('')}</select>
      <button class="ibtn menu-btn" aria-label="Menú">☰</button></header>
    ${verAviso ? `<div class="aviso"><span>📲 Instala la app en tu celular</span><button class="bt">${avisoInstalar ? 'Instalar' : 'Cómo'}</button><button class="x" aria-label="Cerrar">✕</button></div>` : ''}
    <main id="main"><div class="cargando">Consultando…</div></main>`;
  $('.emp').onchange = ev => { f.emp = localStorage.fincasEmp = ev.target.value; f.hacienda = ''; f.tipos = new Set(); cargar(); };
  $('.menu-btn').onclick = menu;
  $('.aviso .bt')?.addEventListener('click', instalar);
  $('.aviso .x')?.addEventListener('click', () => { localStorage.fincasAvisoHasta = Date.now() + 7 * 864e5; $('.aviso').remove(); });
  await cargar();
}

function menu() {
  const h = hoja(`<h3>${NUBE ? esc(usuario(sesion.email)) : 'Modo prueba'}</h3><div class="menu">
      <button data-m="act"><i>⟳</i>Actualizar datos</button>
      ${enApp() ? '' : '<button data-m="inst"><i>📲</i>Instalar en el celular</button>'}
      ${esAdmin ? '<button data-m="usr"><i>👤</i>Usuarios</button>' : ''}
      ${NUBE ? '<button data-m="salir"><i>⎋</i>Salir</button>' : ''}</div>`);
  h.querySelectorAll('[data-m]').forEach(b => b.onclick = () => {
    h.remove();
    ({ act: cargar, inst: instalar, usr: pantallaUsuarios, salir })[b.dataset.m]();
  });
}

async function cargar() {
  const main = $('#main');
  main.innerHTML = '<div class="cargando">Consultando…</div>';
  const [desde, hasta] = rango();
  try {
    res = await datos.resumen(f.emp, f.fuente, desde, hasta);
    datos.actualizado(f.emp).then(a => { const e = $('.act'); if (e && a) e.textContent = 'Fenix al ' + new Date(a).toLocaleString('es-EC', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); }).catch(() => {});
  } catch (e) {
    main.innerHTML = `<div class="card cargando error">${esc(NUBE ? e.message : 'No se pudo leer el sincronizador de esta PC. ¿Está encendido?')}<br><br><button class="lnk reint">Reintentar</button></div>`;
    $('.reint').onclick = cargar;
    return;
  }
  if (f.hacienda && !res.filas.some(r => r.clave === f.hacienda)) f.hacienda = '';
  pintar();
}

function mover(paso) {
  if (f.modo === 'semana') {
    f.sem += paso;
    if (f.sem < 1) { f.anio--; f.sem = semanasDe(f.anio); }
    else if (f.sem > semanasDe(f.anio)) { f.anio++; f.sem = 1; }
  } else if (f.modo === 'mes') {
    const [a, m] = f.mes.split('-').map(Number), d = new Date(Date.UTC(a, m - 1 + paso, 1));
    f.mes = d.toISOString().slice(0, 7);
  } else {
    const d = new Date(f.dia + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + paso); f.dia = d.toISOString().slice(0, 10);
  }
  cargar();
}

function pintar() {
  const [desde, hasta] = rango();
  f.limite = 1000;
  const base = res.filas.filter(baseOk);
  const filas = base.filter(r => (!f.hacienda || r.clave === f.hacienda) && (!f.tipos.size || f.tipos.has(r.tipo)));
  const tot = filas.reduce((a, r) => (a.ing += r.ing, a.egr += r.egr, a.n += r.n, a), { ing: 0, egr: 0, n: 0 });
  const todas = [...new Set(res.filas.map(r => r.clave))].sort((a, b) => nombre(a).localeCompare(nombre(b)));
  const hacs = todas.filter(c => !inv() || !otra(c)), otrasB = inv() ? todas.filter(otra) : [];
  const tiposM = new Map();
  base.filter(r => !f.hacienda || r.clave === f.hacienda).forEach(r => tiposM.set(r.tipo, (tiposM.get(r.tipo) || 0) + r.n));
  const todosTipos = [...tiposM.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const porTipo = new Map();
  filas.forEach(r => porTipo.set(r.tipo, (porTipo.get(r.tipo) || 0) + (inv() && f.pastel === 'ing' ? r.ing : r.egr)));
  const orden = [...porTipo.entries()].map(([t, v]) => ({ t, v })).filter(p => p.v > 0).sort((a, b) => b.v - a.v);
  const partes = orden.slice(0, 7).map((p, i) => ({ ...p, n: inv() ? nomTipo(p.t) : (res.tipos[p.t] || p.t), color: PASTEL[i] }));
  const resto = orden.slice(7).reduce((s, p) => s + p.v, 0);
  if (resto > 0) partes.push({ n: 'Otros', v: resto, color: '#9aa5b1' });
  const sumaP = partes.reduce((s, p) => s + p.v, 0);
  const nomT = t => inv() ? nomTipo(t) : `${t} ${res.tipos[t] || ''}`.trim();
  const txtTipos = !f.tipos.size ? 'Todos' : f.tipos.size === 1 ? nomT([...f.tipos][0]) : `${f.tipos.size} seleccionados`;
  const queVe = `${f.hacienda ? nombre(f.hacienda) : 'Todas las haciendas'} · ${f.modo === 'semana' ? `Semana ${f.sem}` : f.modo === 'mes' ? MESES[+f.mes.slice(5) - 1] : fch(f.dia)}`;
  const selector = f.modo === 'semana'
    ? `<div class="sel"><select class="sem" aria-label="Semana">${Array.from({ length: semanasDe(f.anio) }, (_, i) => i + 1).map(n => `<option value="${n}" ${n === f.sem ? 'selected' : ''}>Semana ${n}</option>`).join('')}</select>
       <select class="anio" aria-label="Año">${[sh.anio - 2, sh.anio - 1, sh.anio, sh.anio + 1].map(a => `<option ${a === f.anio ? 'selected' : ''}>${a}</option>`).join('')}</select></div>`
    : f.modo === 'mes' ? `<input type="month" class="mes" value="${f.mes}" aria-label="Mes">` : `<input type="date" class="dia" value="${f.dia}" aria-label="Día">`;

  $('#main').innerHTML = `
    <div class="arriba"><div class="izq">
      <section class="card">
        <div class="seg">${[['semana', 'Semana'], ['mes', 'Mes'], ['dia', 'Día']].map(([k, t]) => `<button data-modo="${k}" class="${f.modo === k ? 'on' : ''}">${t}</button>`).join('')}</div>
        <div class="paso"><button class="flecha" data-paso="-1" aria-label="Anterior">‹</button>
          <div class="centro">${selector}<div class="rango">${f.modo === 'semana' ? 'Calendario bananero · ' : ''}${fch(desde)}${hasta !== desde ? ' al ' + fch(hasta) : ''}</div></div>
          <button class="flecha" data-paso="1" aria-label="Siguiente">›</button></div>
      </section>
      <section class="card">
        <label class="campo"><span>Hacienda</span><select class="hac"><option value="">Todas las haciendas</option>${hacs.map(c => `<option value="${esc(c)}" ${c === f.hacienda ? 'selected' : ''}>${esc(nombre(c))}</option>`).join('')}
          ${otrasB.length ? `<optgroup label="Bodega central y otras">${otrasB.map(c => `<option value="${esc(c)}" ${c === f.hacienda ? 'selected' : ''}>${esc(nombre(c))}</option>`).join('')}</optgroup>` : ''}</select></label>
        <div class="campo"><span>Mostrar</span><div class="seg">${[['inv', 'Movimientos'], ['con', 'Costos']].map(([k, t]) => `<button data-fu="${k}" class="${f.fuente === k ? 'on' : ''}">${t}</button>`).join('')}</div></div>
        <div class="campo"><span>${inv() ? 'Tipo de movimiento' : 'Rubro'}</span><button class="mbtn">${esc(txtTipos)}<i>▼</i></button>
          <div class="chips">${[...f.tipos].map(t => `<span>${esc(nomT(t))}<button data-qt="${esc(t)}" aria-label="Quitar">✕</button></span>`).join('')}</div></div>
        ${inv() ? `<div class="switches"><label class="sw"><input type="checkbox" class="transf" ${f.transf ? 'checked' : ''}>Transferencias</label>
          ${f.hacienda ? '' : `<label class="sw"><input type="checkbox" class="otras" ${f.otras ? 'checked' : ''}>Incluir bodega central y otras</label>`}</div>` : ''}
      </section>
      <section class="kpis">
        ${inv() ? `<div class="kpi ing"><span>Ingresos</span><b>$${n2(tot.ing)}</b></div>` : ''}
        <div class="kpi egr ${inv() ? '' : 'ancho'}"><span>${inv() ? 'Egresos' : 'Costos'}</span><b>$${n2(tot.egr)}</b></div>
        <div class="kpi ${inv() ? 'ancho' : 'ancho'}"><span>Movimientos</span><b>${n0(tot.n)}</b></div>
      </section>
    </div>
    <section class="card">
      <div class="ptit"><h2>${inv() ? `${f.pastel === 'ing' ? 'Ingresos' : 'Egresos'} por tipo` : 'Costos por rubro'}</h2>
        ${inv() ? `<div class="seg mini">${[['egr', 'Egresos'], ['ing', 'Ingresos']].map(([k, t]) => `<button data-pa="${k}" class="${f.pastel === k ? 'on' : ''}">${t}</button>`).join('')}</div>` : ''}</div>
      <div class="pcont">${pastel3D(partes)}<div class="pley">${partes.map((p, i) => `<div data-i="${i}"><i style="background:${p.color}"></i><span>${esc(p.n)}</span><b>${(100 * p.v / sumaP).toFixed(1)}%</b></div>`).join('')}</div></div>
      <div class="tip" hidden></div>
    </section></div>
    <section class="card">
      <div class="kxtit"><h2>${inv() ? 'Kardex' : 'Detalle de costos'}</h2><span class="cuenta"></span></div>
      <div class="rango">${esc(queVe)}</div>
      <div class="kxbar"><input type="search" class="buscar" placeholder="Buscar artículo, documento, usuario…" value="${esc(f.buscar)}">
        <div class="seg mini">${[['lista', 'Lista'], ['tabla', 'Tabla']].map(([k, t]) => `<button data-vista="${k}" class="${f.vista === k ? 'on' : ''}">${t}</button>`).join('')}</div>
        ${f.vista === 'tabla' ? '<div class="seg mini"><button data-z="-1" aria-label="Letra más pequeña">A−</button><button data-z="1" aria-label="Letra más grande">A+</button></div>' : ''}</div>
      <div class="kxcuerpo"><div class="cargando">Cargando movimientos…</div></div>
      ${f.vista === 'tabla' ? '<div class="nota">Arrastra el borde del título de una columna para ensancharla; doble toque la devuelve a su tamaño.</div>' : ''}
    </section>`;

  // eventos
  document.querySelectorAll('[data-modo]').forEach(b => b.onclick = () => { f.modo = b.dataset.modo; cargar(); });
  document.querySelectorAll('[data-paso]').forEach(b => b.onclick = () => mover(+b.dataset.paso));
  $('.sem')?.addEventListener('change', ev => { f.sem = +ev.target.value; cargar(); });
  $('.anio')?.addEventListener('change', ev => { f.anio = +ev.target.value; f.sem = Math.min(f.sem, semanasDe(f.anio)); cargar(); });
  $('.mes')?.addEventListener('change', ev => { if (ev.target.value) { f.mes = ev.target.value; cargar(); } });
  $('.dia')?.addEventListener('change', ev => { if (ev.target.value) { f.dia = ev.target.value; cargar(); } });
  $('.hac').onchange = ev => { f.hacienda = ev.target.value; pintar(); };
  document.querySelectorAll('[data-fu]').forEach(b => b.onclick = () => { if (f.fuente !== b.dataset.fu) { f.fuente = b.dataset.fu; f.hacienda = ''; f.tipos = new Set(); cargar(); } });
  document.querySelectorAll('[data-pa]').forEach(b => b.onclick = () => { f.pastel = b.dataset.pa; pintar(); });
  document.querySelectorAll('[data-vista]').forEach(b => b.onclick = () => { f.vista = localStorage.fincasVista = b.dataset.vista; pintar(); });
  $('.transf')?.addEventListener('change', ev => { f.transf = ev.target.checked; pintar(); });
  $('.otras')?.addEventListener('change', ev => { f.otras = ev.target.checked; pintar(); });
  document.querySelectorAll('[data-qt]').forEach(b => b.onclick = () => { f.tipos.delete(b.dataset.qt); pintar(); });
  $('.mbtn').onclick = () => hojaTipos(todosTipos, nomT);
  $('.buscar').oninput = ev => { f.buscar = ev.target.value; filtrarKardex(); };
  document.querySelectorAll('[data-z]').forEach(b => b.onclick = () => { f.letra = Math.max(9, Math.min(18, f.letra + +b.dataset.z)); localStorage.fincasLetra = f.letra; const t = $('table.kx'); if (t) t.style.setProperty('--kx', f.letra + 'px'); });
  const tip = $('.tip'), caja = tip.parentElement;
  const marcar = i => document.querySelectorAll('.pie [data-i], .pley [data-i]').forEach(e => e.classList.toggle('apagado', i != null && e.dataset.i !== String(i)));
  document.querySelectorAll('.pie [data-i], .pley [data-i]').forEach(el => {
    const ver = ev => { const p = partes[el.dataset.i], r = caja.getBoundingClientRect(); marcar(el.dataset.i); tip.hidden = false;
      tip.innerHTML = `<b>${esc(p.n)}</b><br>$${n2(p.v)} · ${(100 * p.v / sumaP).toFixed(1)}%`;
      tip.style.left = Math.max(4, Math.min(ev.clientX - r.left + 10, r.width - 190)) + 'px'; tip.style.top = (ev.clientY - r.top + 10) + 'px'; };
    el.onpointermove = ver; el.onpointerdown = ver;
    el.onpointerleave = () => { tip.hidden = true; marcar(null); };
  });
  cargarKardex();
}

function hojaTipos(todos, nomT) {
  const sel = new Set(f.tipos);
  const h = hoja(`<div class="acc"><button data-t="todos">Todos</button><button data-t="nada">Ninguno</button><button class="btn listo">Listo</button></div>
    ${todos.map(([t, n]) => `<label class="op"><input type="checkbox" value="${esc(t)}" ${sel.has(t) ? 'checked' : ''}>${esc(nomT(t))}<small>${n0(n)}</small></label>`).join('')}`);
  const cerrar = () => { h.remove(); f.tipos = sel; pintar(); };
  h.onclick = ev => { if (ev.target === h) cerrar(); };
  h.querySelectorAll('input').forEach(c => c.onchange = () => c.checked ? sel.add(c.value) : sel.delete(c.value));
  h.querySelector('[data-t="todos"]').onclick = () => h.querySelectorAll('input').forEach(c => { c.checked = true; sel.add(c.value); });
  h.querySelector('[data-t="nada"]').onclick = () => h.querySelectorAll('input').forEach(c => { c.checked = false; sel.delete(c.value); });
  h.querySelector('.listo').onclick = cerrar;
}

// ---------- cuadro tipo kardex ----------
function columnas() {
  if (inv()) return [
    ['Fecha', 78, x => fch(x.d.fecha_mov)], ['Hora', 46, x => hora(x.d.hora)], ['Documento', 92, x => x.d.numdoc],
    ['Tipo', 170, x => nomTipo(x.tipo)], ['Código', 86, x => x.d.codart], ['Artículo', 220, x => x.d._art || ''],
    ['Bodega', 110, x => nombre(x.clave)], ['Cantidad', 78, x => n2(x.d.cantidad), 1], ['Costo u.', 76, x => n2(x.d.costo_u), 1],
    ['Ingreso $', 88, x => x.ing ? n2(x.ing) : '', 1, 'ing'], ['Egreso $', 88, x => x.egr ? n2(x.egr) : '', 1, 'egr'],
    ['Proveedor / Cliente', 190, x => x.d._prov || x.d.prov_cli || ''], ['Centro de costo', 92, x => x.d.cod_orden || ''], ['Usuario', 100, x => x.d.user_id || ''],
  ];
  return [
    ['Fecha', 78, x => fch(x.d.fecasi)], ['Asiento', 86, x => x.d.codasi], ['Cuenta', 110, x => x.d.codcta], ['Nombre de la cuenta', 190, x => x.d._cta || ''],
    ['Concepto', 220, x => x.d.concepto], ['Hacienda', 120, x => nombre(x.clave)], ['Rubro', 130, x => res.tipos[x.tipo] || x.tipo],
    ['Costo $', 92, x => n2(x.egr), 1, 'egr'], ['Usuario', 100, x => x.d.user_id || ''],
  ];
}
function tarjeta(x) {
  const d = x.d, monto = x.ing ? `<b class="pos">+$${n2(x.ing)}</b>` : `<b class="neg">−$${n2(x.egr)}</b>`;
  if (inv()) return `<article class="mov"><div class="l1"><span>${esc(nomTipo(x.tipo))}</span>${monto}</div>
    <div class="l2">${esc(d._art || d.codart || '')} · ${n2(d.cantidad)} u × $${n2(d.costo_u)}</div>
    <div class="l3">${fch(d.fecha_mov)} ${hora(d.hora)} · ${esc(nombre(x.clave))} · ${esc(d.user_id || '')} · ${esc(d.numdoc || '')}${d._prov ? ' · ' + esc(d._prov) : ''}</div></article>`;
  return `<article class="mov"><div class="l1"><span>${esc(res.tipos[x.tipo] || x.tipo)}</span>${monto}</div>
    <div class="l2">${esc(d._cta || d.codcta || '')} · ${esc(d.concepto || '')}</div>
    <div class="l3">${fch(d.fecasi)} · ${esc(nombre(x.clave))} · Asiento ${esc(d.codasi || '')} · ${esc(d.user_id || '')}</div></article>`;
}
async function cargarKardex() {
  const yo = ++pedido, caja = $('.kxcuerpo'), [desde, hasta] = rango();
  const excluir = inv() && !f.hacienda && !f.otras ? [...new Set(res.filas.map(r => r.clave))].filter(otra) : [];
  let r;
  try {
    r = await datos.detalle(f.emp, f.fuente, desde, hasta, { clave: f.hacienda, tipos: [...f.tipos], excluir, sinTipos: inv() && !f.transf ? ['ET', 'ST'] : [], limite: f.limite });
  } catch (e) { if (yo === pedido) caja.innerHTML = `<div class="cargando error">${esc(e.message)}</div>`; return; }
  if (yo !== pedido) return;
  const defs = columnas(), clave = 'fincasCols_' + f.fuente;
  kx = { defs, total: r.total, filas: r.filas.map(x => ({ x, t: defs.map(c => String(c[2](x) ?? '')) })) };
  const mas = r.total > r.filas.length ? `<div class="mas">Se muestran los ${n0(r.filas.length)} más recientes de ${n0(r.total)}. <button>Cargar ${n0(Math.min(r.total, 20000))}</button></div>` : '';
  if (!kx.filas.length) caja.innerHTML = '<div class="cargando">Sin movimientos en este periodo.</div>';
  else if (f.vista === 'lista') {
    caja.innerHTML = `<div class="kxlista">${kx.filas.map(o => tarjeta(o.x)).join('')}</div><div class="kxtotal"></div>${mas}`;
  } else {
    const guard = JSON.parse(localStorage.getItem(clave) || 'null');
    const anchos = defs.map((c, i) => guard?.[i] || c[1]);
    caja.innerHTML = `<div class="kxcont"><table class="kx" style="--kx:${f.letra}px"><colgroup>${anchos.map((a, i) => `<col data-ini="${defs[i][1]}" style="width:${a}px">`).join('')}</colgroup>
      <thead><tr>${defs.map(c => `<th class="${c[3] ? 'num' : ''}">${esc(c[0])}<span class="rz"></span></th>`).join('')}</tr></thead>
      <tbody>${kx.filas.map(o => `<tr>${o.t.map((v, j) => `<td class="${defs[j][3] ? 'num' : ''}">${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody><tfoot><tr></tr></tfoot></table></div>${mas}`;
    ajustables(caja.querySelector('table.kx'), clave);
  }
  caja.querySelector('.mas button')?.addEventListener('click', () => { f.limite = 20000; cargarKardex(); });
  filtrarKardex();
}
function ajustables(tabla, clave) {
  const cols = [...tabla.querySelectorAll('col')];
  const ancho = () => { tabla.style.width = cols.reduce((s, c) => s + parseFloat(c.style.width), 0) + 'px'; };
  const guardar = () => localStorage.setItem(clave, JSON.stringify(cols.map(c => parseFloat(c.style.width))));
  ancho();
  tabla.querySelectorAll('th .rz').forEach((h, i) => {
    let ultimoToque = 0;
    h.onpointerdown = ev => {
      ev.preventDefault(); ev.stopPropagation();
      if (Date.now() - ultimoToque < 350) { cols[i].style.width = cols[i].dataset.ini + 'px'; ancho(); guardar(); return; }   // doble toque
      ultimoToque = Date.now();
      h.setPointerCapture(ev.pointerId);
      const x0 = ev.clientX, w0 = parseFloat(cols[i].style.width);
      h.onpointermove = e => { cols[i].style.width = Math.max(30, w0 + e.clientX - x0) + 'px'; ancho(); };
      h.onpointerup = () => { h.onpointermove = h.onpointerup = null; guardar(); };
    };
  });
}
function filtrarKardex() {
  if (!kx) return;
  const q = f.buscar.toLowerCase(), els = document.querySelectorAll(f.vista === 'lista' ? '.kxlista .mov' : 'table.kx tbody tr');
  let ing = 0, egr = 0, n = 0;
  kx.filas.forEach((o, i) => { const ok = !q || o.t.some(v => v.toLowerCase().includes(q)); if (els[i]) els[i].hidden = !ok; if (ok) { ing += o.x.ing || 0; egr += o.x.egr || 0; n++; } });
  const pie = $('table.kx tfoot tr');
  if (pie) pie.innerHTML = kx.defs.map((c, j) => `<td class="${c[3] ? 'num' : ''}">${j === 0 ? 'Total' : c[4] === 'ing' ? n2(ing) : c[4] === 'egr' ? n2(egr) : ''}</td>`).join('');
  const tl = $('.kxtotal');
  if (tl) tl.innerHTML = `<span>${n0(n)} movimientos</span><span>${inv() ? `<span class="pos">+$${n2(ing)}</span> · ` : ''}<span class="neg">−$${n2(egr)}</span></span>`;
  const cu = $('.cuenta'); if (cu) cu.textContent = `${n0(n)} de ${n0(kx.total)}`;
}

// ---------- usuarios (solo super usuario) ----------
async function pantallaUsuarios() {
  const h = hoja(`<h3>👤 Usuarios de la app</h3>
    <form class="nuevo" style="display:flex;flex-direction:column;gap:10px;padding-bottom:14px;border-bottom:1px solid #eef1f5">
      <b style="font-size:14px">Crear usuario o cambiar su contraseña</b>
      <input name="u" type="text" placeholder="Usuario (ej. JUAN PEREZ)" autocomplete="off" autocapitalize="characters" required>
      <input name="c" type="password" placeholder="Contraseña (mínimo 6)" autocomplete="new-password" minlength="6" required>
      <label class="sw"><input type="checkbox" name="a">Super usuario (puede crear usuarios)</label>
      <button type="submit" class="btn">Guardar usuario</button><div class="msg"></div></form>
    <div class="lista"><div class="cargando">Cargando…</div></div>
    <button class="btn2 cerrar" style="width:100%;margin-top:10px">Cerrar</button>`);
  h.querySelector('.cerrar').onclick = () => h.remove();
  const lista = async () => {
    try {
      const us = await nube('rpc/mv_usuarios', {});
      h.querySelector('.lista').innerHTML = us.map(u => `<label class="op">${esc(usuario(u.email))}${u.admin ? ' ⭐' : ''}
        ${u.email === sesion.email ? '<small>(tú)</small>' : `<small><button class="lnk" data-q="${esc(u.email)}" style="color:var(--rojo)">Quitar</button></small>`}</label>`).join('');
      h.querySelectorAll('[data-q]').forEach(b => b.onclick = async ev => {
        ev.preventDefault();
        if (!confirm(`¿Quitar el usuario ${usuario(b.dataset.q)}? Ya no podrá entrar.`)) return;
        try { await nube('rpc/mv_quitar_usuario', { p_email: b.dataset.q }); lista(); } catch (e) { alert(e.message); }
      });
    } catch (e) { h.querySelector('.lista').innerHTML = `<div class="error">${esc(e.message)}</div>`; }
  };
  h.querySelector('.nuevo').onsubmit = async ev => {
    ev.preventDefault();
    const fo = ev.target, msg = fo.querySelector('.msg'), u = fo.u.value.trim().normalize('NFD').replace(/[̀-ͯ]/g, '');
    try {
      await nube('rpc/mv_crear_usuario', { p_usuario: u, p_clave: fo.c.value, p_admin: fo.a.checked });
      msg.innerHTML = `<span class="pos">Listo: ${esc(u.toUpperCase())} ya puede entrar.</span>`; fo.reset(); lista();
    } catch (e) { msg.innerHTML = `<span class="error">${esc(e.message)}</span>`; }
  };
  lista();
}

// ---------- arranque ----------
window.addEventListener('beforeinstallprompt', ev => { ev.preventDefault(); avisoInstalar = ev; botonesInstalar(); });
window.addEventListener('appinstalled', () => { avisoInstalar = null; document.querySelector('.aviso')?.remove(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

iniciar();
