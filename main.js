import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const $ = (id) => document.getElementById(id);
const MODEL_URL = './models/Betlemme_Nativita.glb';
const WALK = 3.5, RUN = 7;          // m/s
const SEND_MS = 100;
const MODEL_YAW_OFFSET = 0;         // se i personaggi guardano "all'indietro" metti Math.PI

// Coordinate: server = Blender (X est, Y nord, Z alto) -> three.js (x, z, -y)
const toThree = (x, y, z) => new THREE.Vector3(x, z, -y);

import { createNet } from './net.js';
let net;
try { net = await createNet(); }
catch (e) { document.body.insertAdjacentHTML('beforeend', `<p style="position:fixed;z-index:99;top:20px;left:20px;right:20px;background:#400;color:#fff;padding:12px;border-radius:8px">${e.message}</p>`); throw e; }

/* ---------------- caricamento modello (parte subito, in parallelo al login) ---------------- */
let loadPct = 0;
const mb = (n) => (n / 1048576).toFixed(1);
const setSt = (id, txt, cls = '') => { const el = $(id); if (el) { el.textContent = txt; el.className = cls; } };
setSt('st-boot', '✓ Applicazione avviata', 'ok');
setSt('st-model', '⏳ Modello 3D: connessione…');
const t0 = performance.now();
const modelPromise = new Promise((ok, ko) => {
  new GLTFLoader().load(MODEL_URL, (g) => {
    $('mbar').style.width = '100%';
    setSt('st-model', `✓ Modello 3D pronto (${((performance.now() - t0) / 1000).toFixed(0)} s)`, 'ok'); ok(g);
  }, (e) => {
    const sec = ((performance.now() - t0) / 1000).toFixed(0);
    if (e.lengthComputable && e.total && e.loaded <= e.total) {
      loadPct = e.loaded / e.total; const pct = Math.min(99, Math.round(loadPct * 100));
      $('lbar').style.width = $('mbar').style.width = pct + '%'; $('lpct').textContent = pct + '%';
      setSt('st-model', `⏳ Modello 3D: ${pct}% (${mb(e.loaded)} / ${mb(e.total)} MB, ${sec} s)`);
    } else {
      setSt('st-model', `⏳ Modello 3D: scaricati ${mb(e.loaded)} MB (${sec} s)`);
      $('lpct').textContent = mb(e.loaded) + ' MB scaricati';
    }
  }, (e) => {
    setSt('st-model', '❌ Modello 3D non caricato: ' + (e && e.message ? e.message : 'file non trovato (' + MODEL_URL + ')'), 'bad'); ko(e);
  });
});
modelPromise.catch(() => {});
setSt('st-map', '⏳ Mappa: caricamento…');
const mapPromise = net.getMap();
mapPromise.then(() => setSt('st-map', '✓ Mappa caricata', 'ok'), (e) => setSt('st-map', '❌ Mappa non caricata: ' + (e.message || e), 'bad'));

/* ---------------- schermata di accesso ---------------- */
let selected = null, joining = false, lobbyTimer;
const taken = new Set();
async function refreshLobby() {
  try {
    const l = await net.getLobby();
    setSt('st-lobby', `✓ Personaggi caricati (${l.characters.length})`, 'ok');
    $('count').textContent = `${l.players}/${l.max} presenti`;
    const grid = $('grid');
    if (!grid.children.length || grid.children.length !== l.characters.length) {
      grid.innerHTML = '';
      for (const c of l.characters) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'ch'; b.dataset.id = c.id;
        b.innerHTML = `<i style="background:${c.color}"></i><b></b><small></small>`;
        b.querySelector('b').textContent = c.name; b.querySelector('small').textContent = c.role;
        b.onclick = () => { if (b.classList.contains('taken')) return; selected = c.id; syncLobby(); };
        grid.appendChild(b);
      }
    }
    taken.clear();
    for (const c of l.characters) {
      const b = grid.querySelector(`[data-id="${c.id}"]`);
      b.classList.toggle('taken', !c.available);
      b.dataset.by = c.taken_by || '';
      if (!c.available) taken.add(c.id);
    }
    if (selected && taken.has(selected)) selected = null;
    syncLobby();
    if (!l.characters.length) setSt('st-lobby', '❌ Nessun personaggio nel database (controlla 02_dati.sql)', 'bad');
  } catch (e) { setSt('st-lobby', '❌ Personaggi non caricati: ' + (e.message || e), 'bad'); console.warn('Lobby:', e); }
}
function syncLobby() {
  for (const b of $('grid').children) b.classList.toggle('sel', b.dataset.id === selected);
  $('enter').disabled = joining || !selected || !$('nick').value.trim();
  $('st-hint').textContent = joining ? '' : !$('nick').value.trim() ? '👉 Scrivi il tuo nome' : !selected ? '👉 Scegli un personaggio' : '';
}
$('nick').addEventListener('input', syncLobby);
try { $('nick').value = localStorage.getItem('presepe_nick') || ''; } catch {}
setSt('st-lobby', '⏳ Personaggi: caricamento…');
refreshLobby(); lobbyTimer = setInterval(refreshLobby, 2500);

$('enter').onclick = async () => {
  joining = true; syncLobby(); $('err').textContent = '';
  let joinedOk = false;
  try {
    const nick = $('nick').value.trim();
    try { localStorage.setItem('presepe_nick', nick); } catch {}
    const j = await net.join(nick, selected);
    joinedOk = true;
    clearInterval(lobbyTimer);
    $('login').classList.add('hidden');
    $('loading').style.display = 'flex';
    const [gltf, map] = await Promise.all([modelPromise, mapPromise]);
    $('loading').style.display = 'none';
    startGame(j, gltf, map, nick);
  } catch (e) {
    joining = false; $('err').textContent = e.message;
    if (joinedOk) { try { net.leave(); } catch {} }
    $('loading').style.display = 'none'; $('login').classList.remove('hidden');
    clearInterval(lobbyTimer); lobbyTimer = setInterval(refreshLobby, 2500);
    refreshLobby();
  }
};

/* ---------------- gioco ---------------- */
function startGame(session, gltf, map, nick) {
  const myId = session.character;
  $('hud').style.display = 'block';

  const canvas = $('c');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b1030);
  scene.fog = new THREE.Fog(0x0b1030, 70, 280);
  scene.add(new THREE.HemisphereLight(0x8fa0ff, 0x2a2a1e, 0.9));
  scene.add(gltf.scene);
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 600);

  // Le 55 luci del modello sarebbero troppo pesanti: teniamo le 16 più forti.
  const lights = [];
  gltf.scene.traverse((o) => { if (o.isPointLight || o.isSpotLight) lights.push(o); });
  lights.sort((a, b) => b.intensity - a.intensity).slice(16).forEach((l) => { l.visible = false; });
  // Le luci di Blender sono molto più forti di quanto serve in three.js: le riduciamo.
  // Si può regolare dall'indirizzo: ?luce=0.03 (più scuro) o ?luce=0.1 (più chiaro); ?esp=0.8 cambia l'esposizione.
  const qs = new URLSearchParams(location.search);
  const LIGHT_SCALE = parseFloat(qs.get('luce')) || 0.05;
  lights.forEach((l) => { l.intensity *= LIGHT_SCALE; });
  renderer.toneMappingExposure = parseFloat(qs.get('esp')) || 1;

  // Animazione della stella
  const mixer = new THREE.AnimationMixer(gltf.scene);
  const starClip = gltf.animations.find((a) => /stella/i.test(a.name));
  if (starClip) mixer.clipAction(starClip).play();

  // Superfici su cui si cammina
  const groundMeshes = [];
  for (const n of ['Terreno', 'Piazza', 'Sentiero_grotta', 'Pavimento_grotta', 'Strada_main', 'Strada_cross', 'Strada_ne', 'Strada_nord', 'Strada_nw', 'Strada_se', 'Strada_sw']) {
    gltf.scene.getObjectByName(n)?.traverse((o) => { if (o.isMesh) groundMeshes.push(o); });
  }
  const ray = new THREE.Raycaster(); const down = new THREE.Vector3(0, -1, 0);
  const groundCache = new Map();
  function groundAt(x, z, refY) {
    const key = Math.round(x * 2) + ',' + Math.round(z * 2);
    let hs = groundCache.get(key);
    if (!hs) {
      ray.set(new THREE.Vector3(Math.round(x * 2) / 2, 120, Math.round(z * 2) / 2), down);
      hs = ray.intersectObjects(groundMeshes, false).map((h) => h.point.y).sort((a, b) => b - a);
      groundCache.set(key, hs);
    }
    for (const h of hs) if (h <= refY + 2) return h;
    return null;
  }

  // Entità: tutti i personaggi del catalogo (giocabili e non)
  const ents = new Map();
  for (const c of map.characters) {
    const node = gltf.scene.getObjectByName(c.blend_object);
    if (!node) continue;
    const wrapper = new THREE.Group();
    wrapper.position.copy(toThree(c.spawn_x, c.spawn_y, c.spawn_z));
    wrapper.rotation.y = c.spawn_rot;
    scene.add(wrapper);
    node.parent?.remove(node);
    node.position.set(0, 0, 0); node.quaternion.identity();
    wrapper.add(node);
    const box = new THREE.Box3().setFromObject(node);
    const tag = document.createElement('div'); tag.className = 'tag' + (c.id === myId ? ' me' : '');
    $('tags').appendChild(tag);
    ents.set(c.id, { c, wrapper, node, h: Math.max(1, box.max.y - box.min.y), tag, online: false, nick: '',
      tx: wrapper.position.x, ty: wrapper.position.y, tz: wrapper.position.z, tyaw: c.spawn_rot, anim: 'idle',
      bubble: '', bubbleUntil: 0, fx: null, faceUntil: 0 });
  }
  const me = ents.get(myId);
  if (!me) { alert('Personaggio non trovato nel modello 3D.'); return; }
  me.online = true; me.nick = nick;
  let myYaw = me.wrapper.rotation.y, myY = me.wrapper.position.y;

  /* ----- HUD ----- */
  let onlineCount = 1;
  const topbar = () => { $('top').textContent = `${nick} · ${me.c.name} · ${onlineCount}/15 presenti`; };
  topbar();
  const logEl = $('log');
  function addLog(text) {
    const d = document.createElement('div'); d.textContent = text; logEl.appendChild(d);
    while (logEl.children.length > 8) logEl.firstChild.remove();
    setTimeout(() => d.remove(), 12000);
  }
  const VERB = { saluta: 'saluta', adora: 'adora', dona: 'offre un dono a', abbraccia: 'abbraccia', inchino: 'si inchina davanti a', canta: 'canta' };
  const nameOf = (id) => { const e = ents.get(id); return e ? (e.online && e.nick ? e.nick : e.c.name) : id; };

  function applyState(list) {
    const seen = new Set();
    for (const p of list) {
      const e = ents.get(p.character_id); if (!e) continue;
      seen.add(p.character_id);
      e.nick = p.nickname; e.anim = p.anim;
      if (p.character_id === myId) continue;
      if (!e.online) { e.wrapper.position.copy(toThree(p.x, p.y, p.z)); }
      e.online = true;
      const t = toThree(p.x, p.y, p.z); e.tx = t.x; e.ty = t.y; e.tz = t.z; e.tyaw = p.rot;
    }
    for (const [id, e] of ents) {
      if (id === myId || !e.c.is_playable || seen.has(id) || !e.online) continue;
      e.online = false; e.nick = '';            // torna statua al suo posto
      e.wrapper.position.copy(toThree(e.c.spawn_x, e.c.spawn_y, e.c.spawn_z));
      e.wrapper.rotation.y = e.c.spawn_rot; e.node.position.set(0, 0, 0); e.node.rotation.set(0, 0, 0);
    }
    onlineCount = list.length; topbar();
  }

  function onInteraction(ev) {
    const from = ents.get(ev.from), to = ev.to ? ents.get(ev.to) : null;
    if (ev.type === 'parla') {
      addLog(`${ev.from_name}: ${ev.message}`);
      if (from) { from.bubble = ev.message; from.bubbleUntil = performance.now() + 6000; }
      return;
    }
    addLog(`${ev.from_name} ${VERB[ev.type] || ev.label}${to ? ' ' + nameOf(ev.to) : ''}${ev.message ? ': ' + ev.message : ''}`);
    if (from) {
      from.fx = { type: ev.type, t0: performance.now() };
      if (to) {
        const yaw = Math.atan2(to.wrapper.position.x - from.wrapper.position.x, to.wrapper.position.z - from.wrapper.position.z) + MODEL_YAW_OFFSET;
        from.faceYaw = yaw; from.faceUntil = performance.now() + 2500;
        if (from === me) myYaw = yaw;
      }
    }
  }

  /* ----- rete ----- */
  net.connect({
    hello: (d) => applyState(d.state),
    state: (list) => applyState(list),
    interaction: onInteraction,
    joined: (d) => { if (d.character !== myId) addLog(`${d.nickname} è entrato come ${ents.get(d.character)?.c.name ?? d.character}`); },
    left: (d) => { if (d.character !== myId) addLog(`${d.nickname} ha lasciato il presepe`); },
    error: (m) => { alert(m || 'Sessione terminata.'); location.reload(); },
  });
  const bye = () => net.beacon();
  addEventListener('pagehide', bye);
  $('leave').onclick = async () => { removeEventListener('pagehide', bye); await net.leave().catch(() => {}); location.reload(); };

  /* ----- input ----- */
  const keys = new Set();
  const typing = () => document.activeElement && document.activeElement.tagName === 'INPUT';
  addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !typing()) { $('chat').focus(); e.preventDefault(); return; }
    if (e.key === 'Escape') $('chat').blur();
    if (!typing()) keys.add(e.key.toLowerCase());
  });
  addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
  addEventListener('blur', () => keys.clear());

  let camYaw = myYaw + Math.PI, camPitch = 0.35, camDist = 7;
  let drag = null;
  canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    camYaw -= (e.clientX - drag.x) * 0.006; camPitch = Math.max(0.05, Math.min(1.3, camPitch + (e.clientY - drag.y) * 0.005));
    drag = { x: e.clientX, y: e.clientY };
  });
  canvas.addEventListener('pointerup', () => { drag = null; });
  canvas.addEventListener('wheel', (e) => { camDist = Math.max(2.5, Math.min(18, camDist + e.deltaY * 0.01)); e.preventDefault(); }, { passive: false });

  const joy = { x: 0, y: 0 }; const joyEl = $('joy');
  function joyMove(e) {
    const r = joyEl.getBoundingClientRect();
    let dx = (e.clientX - (r.left + r.width / 2)) / 40, dy = (e.clientY - (r.top + r.height / 2)) / 40;
    const m = Math.hypot(dx, dy); if (m > 1) { dx /= m; dy /= m; }
    joy.x = dx; joy.y = -dy; joyEl.firstElementChild.style.transform = `translate(${dx * 30}px,${dy * 30}px)`;
  }
  joyEl.addEventListener('pointerdown', (e) => { joyEl.setPointerCapture(e.pointerId); joyMove(e); e.stopPropagation(); });
  joyEl.addEventListener('pointermove', (e) => { if (e.buttons || e.pressure) joyMove(e); });
  const joyEnd = () => { joy.x = joy.y = 0; joyEl.firstElementChild.style.transform = ''; };
  joyEl.addEventListener('pointerup', joyEnd); joyEl.addEventListener('pointercancel', joyEnd);

  /* ----- interazioni ----- */
  const itypes = map.interactions;
  const nearDist = (e) => Math.hypot(e.wrapper.position.x - me.wrapper.position.x, e.wrapper.position.z - me.wrapper.position.z);
  let nearest = null, shownKey = '';
  function updateTargetPanel() {
    let best = null, bd = 12;
    for (const [id, e] of ents) {
      if (id === myId || !(e.online || !e.c.is_playable)) continue;
      const d = nearDist(e); if (d < bd) { bd = d; best = e; }
    }
    nearest = best ? { e: best, d: bd } : null;
    const panel = $('target');
    const key = best ? best.c.id + ':' + itypes.filter((t) => t.range_m >= bd).map((t) => t.code).join() : 'none';
    if (key === shownKey) { if (best) panel.querySelector('.who').textContent = whoText(best, bd); return; }
    shownKey = key;
    if (!best) { panel.style.display = 'none'; return; }
    panel.style.display = 'block';
    panel.querySelector('.who').textContent = whoText(best, bd);
    const btns = panel.querySelector('.btns'); btns.innerHTML = '';
    for (const t of itypes) {
      if (t.needs_text || t.code === 'canta' || t.range_m < bd) continue;
      const b = document.createElement('button'); b.textContent = t.label; b.onclick = () => act(t.code, best.c.id); btns.appendChild(b);
    }
  }
  const whoText = (e, d) => `${e.online && e.nick ? e.nick + ' — ' : ''}${e.c.name} · ${d.toFixed(1)} m`;
  async function act(type, to, message) {
    try { const p = me.wrapper.position; await net.interact({ to: to ?? null, type, message, x: +p.x.toFixed(2), y: +(-p.z).toFixed(2), z: +p.y.toFixed(2) }); }
    catch (e) { if (e.status === 401) location.reload(); addLog('⚠ ' + e.message); }
  }
  $('chatrow').onsubmit = (e) => { e.preventDefault(); const v = $('chat').value.trim(); if (v) act('parla', null, v); $('chat').value = ''; $('chat').blur(); };
  const singBtn = document.createElement('button'); singBtn.textContent = 'Canta'; singBtn.type = 'button';
  singBtn.style.cssText = 'padding:10px 12px;font:inherit;background:#2a2036;color:#f4ead2;border:1px solid #6a5a3a;border-radius:8px;cursor:pointer';
  singBtn.onclick = () => act('canta', null, null); $('chatrow').insertBefore(singBtn, $('chatrow').firstChild);

  /* ----- ciclo di gioco ----- */
  const clock = new THREE.Clock();
  let lastSend = 0, sending = false, lastSent = '', lastForced = 0;
  const camTarget = new THREE.Vector3();
  const v = new THREE.Vector3();
  const shortest = (a, b) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };

  function resize() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
  addEventListener('resize', resize); resize();

  function frame() {
    requestAnimationFrame(frame);
    const dt = Math.min(clock.getDelta(), 0.1), now = performance.now(), t = now / 1000;
    mixer.update(dt);

    // movimento del giocatore
    let fx = 0, fz = 0;
    if (!typing()) {
      if (keys.has('w') || keys.has('arrowup')) fz += 1;
      if (keys.has('s') || keys.has('arrowdown')) fz -= 1;
      if (keys.has('d') || keys.has('arrowright')) fx += 1;
      if (keys.has('a') || keys.has('arrowleft')) fx -= 1;
    }
    fx += joy.x; fz += joy.y;
    const mag = Math.min(1, Math.hypot(fx, fz));
    let anim = 'idle';
    if (mag > 0.05) {
      const run = keys.has('shift') || Math.hypot(joy.x, joy.y) > 0.9;
      const speed = (run ? RUN : WALK) * mag;
      const dx = (-Math.sin(camYaw)) * fz + Math.cos(camYaw) * fx, dz = (-Math.cos(camYaw)) * fz + (-Math.sin(camYaw)) * fx;
      const len = Math.hypot(dx, dz), ux = dx / len, uz = dz / len;
      const sx = ux * speed * dt, sz = uz * speed * dt;
      const p = me.wrapper.position, lim = map.bound;
      const tryMove = (nx, nz) => {
        if (Math.abs(nx) > lim || Math.abs(nz) > lim) return false;
        const g = groundAt(nx, nz, myY); if (g === null) return false;
        if (g - myY > Math.hypot(nx - p.x, nz - p.z) * 1.3 + 0.02) return false; // troppo ripido
        p.x = nx; p.z = nz; return true;
      };
      if (tryMove(p.x + sx, p.z + sz) || tryMove(p.x + sx, p.z) || tryMove(p.x, p.z + sz)) anim = run ? 'run' : 'walk';
      myYaw += shortest(myYaw, Math.atan2(ux, uz) + MODEL_YAW_OFFSET) * Math.min(1, dt * 12);
      me.faceUntil = 0;
    }
    const g = groundAt(me.wrapper.position.x, me.wrapper.position.z, myY);
    if (g !== null) myY += (g - myY) * Math.min(1, dt * 15);
    me.wrapper.position.y = myY; me.wrapper.rotation.y = me.faceUntil > now ? me.faceYaw : myYaw;
    me.anim = anim;

    // invio posizione
    if (now - lastSend > SEND_MS && !sending) {
      const p = me.wrapper.position;
      const payload = { x: +p.x.toFixed(2), y: +(-p.z).toFixed(2), z: +p.y.toFixed(2), rot: +myYaw.toFixed(3), anim };
      const sig = `${payload.x},${payload.y},${payload.rot},${anim}`;
      if (sig !== lastSent || now - lastSend > 3000) {
        lastSend = now; lastSent = sig; sending = true;
        net.move(payload).then((r) => {
          const dx = r.x - payload.x, dy = r.y - payload.y;
          if (Math.hypot(dx, dy) > 2) { me.wrapper.position.x = r.x; me.wrapper.position.z = -r.y; myY = r.z; }
        }).catch((e) => { if (e.status === 401) location.reload(); }).finally(() => { sending = false; });
      }
    }

    // altri giocatori + animazioni
    for (const [id, e] of ents) {
      if (id !== myId && e.online) {
        const k = 1 - Math.exp(-dt * 12), w = e.wrapper;
        if (Math.hypot(e.tx - w.position.x, e.tz - w.position.z) > 10) w.position.set(e.tx, e.ty, e.tz);
        w.position.x += (e.tx - w.position.x) * k; w.position.y += (e.ty - w.position.y) * k; w.position.z += (e.tz - w.position.z) * k;
        const ty = e.faceUntil > now ? e.faceYaw : e.tyaw;
        w.rotation.y += shortest(w.rotation.y, ty) * k;
      }
      const n = e.node; let by = 0, rx = 0, rz = 0, sc = 1;
      const moving = e.anim === 'walk' || e.anim === 'run';
      if (e.online && moving) { const f = e.anim === 'run' ? 14 : 9; by = Math.abs(Math.sin(t * f + id.length)) * (e.anim === 'run' ? 0.1 : 0.06); rz = Math.sin(t * f * 0.5) * 0.04; }
      if (e.fx) {
        const el = (now - e.fx.t0) / 1000, dur = e.fx.type === 'canta' ? 3 : 1.6;
        if (el > dur) e.fx = null; else {
          const ph = Math.sin(Math.PI * el / dur);
          switch (e.fx.type) {
            case 'saluta': by += Math.abs(Math.sin(el * 9)) * 0.22 * ph; rz += Math.sin(el * 14) * 0.12 * ph; break;
            case 'inchino': case 'adora': rx += 0.7 * ph; break;
            case 'dona': rx += 0.35 * ph; by += Math.abs(Math.sin(el * 6)) * 0.12 * ph; break;
            case 'abbraccia': sc += 0.07 * ph; rz += Math.sin(el * 8) * 0.06 * ph; break;
            case 'canta': by += Math.abs(Math.sin(el * 7)) * 0.1; rz += Math.sin(el * 5) * 0.1 * ph; break;
          }
        }
      }
      n.position.y = by; n.rotation.x = rx; n.rotation.z = rz; n.scale.setScalar(sc);
    }

    // camera
    camTarget.copy(me.wrapper.position); camTarget.y += me.h * 0.85;
    camera.position.set(
      camTarget.x + Math.sin(camYaw) * Math.cos(camPitch) * camDist,
      camTarget.y + Math.sin(camPitch) * camDist,
      camTarget.z + Math.cos(camYaw) * Math.cos(camPitch) * camDist);
    const cg = groundAt(camera.position.x, camera.position.z, camera.position.y);
    if (cg !== null && camera.position.y < cg + 0.6) camera.position.y = cg + 0.6;
    camera.lookAt(camTarget);

    updateTargetPanel();
    updateTags(now);
    renderer.render(scene, camera);
  }

  function updateTags(now) {
    camera.updateMatrixWorld();
    for (const [id, e] of ents) {
      const wp = e.wrapper.position;
      const dist = camera.position.distanceTo(wp);
      const show = dist < (e.online ? 90 : 28);
      if (!show) { e.tag.style.display = 'none'; continue; }
      v.set(wp.x, wp.y + e.h + 0.3, wp.z).project(camera);
      if (v.z > 1) { e.tag.style.display = 'none'; continue; }
      e.tag.style.display = 'block';
      e.tag.style.left = ((v.x + 1) / 2 * innerWidth) + 'px'; e.tag.style.top = ((1 - v.y) / 2 * innerHeight) + 'px';
      const label = e.online ? `${e.nick} · ${e.c.name}` : (e.c.is_playable ? `${e.c.name} (libero)` : e.c.name);
      const bubble = e.bubbleUntil > now ? e.bubble : '';
      const sig = label + '|' + bubble;
      if (e.tagSig !== sig) {
        e.tagSig = sig; e.tag.innerHTML = '';
        if (bubble) { const b = document.createElement('span'); b.className = 'bubble'; b.textContent = bubble; e.tag.appendChild(b); }
        const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = label; if (!e.online) nm.style.opacity = .7; e.tag.appendChild(nm);
      }
    }
  }
  frame();
}
