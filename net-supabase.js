import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.97.0/+esm';

const MSG = { NOT_AUTH: 'Accesso non riuscito.', BAD_NICK: 'Inserisci un nome (1-24 caratteri).', BAD_CHARACTER: 'Personaggio non valido.',
  TAKEN: 'Personaggio già scelto da un altro.', FULL: 'Il presepe è pieno (15/15). Riprova tra poco.', NO_SESSION: 'Sessione terminata.',
  BAD_TYPE: 'Interazione sconosciuta.', NEED_TEXT: 'Scrivi un messaggio.', SELF: 'Non puoi interagire con te stesso.',
  BAD_TARGET: 'Destinatario inesistente.', NOT_PRESENT: 'Quel personaggio non è nel presepe.', TOO_FAR: 'Sei troppo lontano.',
  NEED_TARGET: 'Scegli a chi rivolgerti.', COOLDOWN: 'Aspetta un attimo.' };
const fail = (error) => {
  const code = Object.keys(MSG).find((k) => (error.message || '').includes(k));
  throw Object.assign(new Error(code ? MSG[code] : (error.message || 'Errore di rete')), { status: code === 'NO_SESSION' || code === 'NOT_AUTH' ? 401 : 400 });
};
const ok = ({ data, error }) => { if (error) fail(error); return data; };

export async function create(cfg) {
  if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) throw new Error('Compila supabaseUrl e supabaseAnonKey in public/config.js');
  const sb = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { auth: { persistSession: false }, realtime: { params: { eventsPerSecond: 20 } } });
  let me = null, accessToken = null, channel = null, handlers = {}, hb = 0, hbBusy = false, flushT = null;
  const players = new Map(); // character_id -> {slot,nickname,character_id,x,y,z,rot,anim,seen}
  const STALE_MS = 8000;     // nessun movimento da 8 s => considerato uscito (lato schermo)

  const list = () => { const t = Date.now(); return [...players.values()].filter((p) => p.character_id === me.character || t - p.seen < STALE_MS); };
  const flush = () => { flushT = null; handlers.state?.(list()); };
  const scheduleFlush = () => { if (!flushT) flushT = setTimeout(flush, 100); };
  const fromRow = (r) => ({ slot: r.slot, nickname: r.nickname, character_id: r.character_id, x: r.x, y: r.y, z: r.z, rot: r.rot, anim: r.anim, seen: Date.now() });

  return {
    async getLobby() {
      const rows = ok(await sb.from('lobby').select('*'));
      return { players: rows.filter((r) => !r.available).length, max: 15, characters: rows };
    },
    async getMap() {
      const [characters, points, interactions] = await Promise.all([
        sb.from('characters').select('*').then(ok), sb.from('map_points').select('*').then(ok), sb.from('interaction_types').select('*').then(ok)]);
      return { bound: 198, characters, points, interactions };
    },
    async join(nickname, character) {
      const a = await sb.auth.signInAnonymously();
      if (a.error) throw new Error('Accesso anonimo non riuscito: abilitalo in Supabase (Authentication → Sign In / Providers → Anonymous).');
      accessToken = a.data.session.access_token;
      const r = ok(await sb.rpc('join_game', { p_nickname: nickname, p_character: character }));
      me = { slot: r.slot, character: r.character_id, nickname: r.nickname };
      players.set(me.character, fromRow(r));
      return { slot: me.slot, character: me.character, state: [] };
    },
    connect(h) {
      handlers = h;
      channel = sb.channel('presepe', { config: { broadcast: { self: false } } });
      channel.on('broadcast', { event: 'pos' }, ({ payload: p }) => {
        const e = players.get(p.c); if (!e) return;
        Object.assign(e, { x: p.x, y: p.y, z: p.z, rot: p.r, anim: p.a, seen: Date.now() }); scheduleFlush();
      });
      channel.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'sessions' }, ({ new: r }) => {
        players.set(r.character_id, fromRow(r)); scheduleFlush();
        if (r.character_id !== me.character) h.joined?.({ slot: r.slot, character: r.character_id, nickname: r.nickname });
      });
      channel.on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'sessions' }, ({ old: r }) => {
        const e = r.character_id ? players.get(r.character_id) : [...players.values()].find((p) => p.slot === r.slot);
        if (!e) return; players.delete(e.character_id); scheduleFlush();
        if (e.character_id !== me.character) h.left?.({ slot: e.slot, character: e.character_id, nickname: e.nickname });
      });
      channel.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'interactions' }, ({ new: r }) => {
        const t = this._types?.find((x) => x.code === r.type);
        h.interaction?.({ id: r.id, from: r.from_char, from_name: players.get(r.from_char)?.nickname ?? r.from_char, to: r.to_char,
          type: r.type, label: t?.label ?? r.type, message: r.message, at: Date.parse(r.created_at) });
      });
      channel.subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          const rows = ok(await sb.from('sessions').select('slot,nickname,character_id,x,y,z,rot,anim'));
          for (const r of rows) if (r.character_id !== me.character) players.set(r.character_id, fromRow(r));
          this._types = ok(await sb.from('interaction_types').select('code,label'));
          handlers.hello?.({ state: list() }); 
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') console.warn('Realtime:', status);
      });
      const tick = setInterval(scheduleFlush, 2000);   // fa sparire chi non si muove/trasmette più
      return () => { clearInterval(tick); sb.removeChannel(channel); };
    },
    async move(p) {
      const mine = players.get(me.character); if (mine) Object.assign(mine, { x: p.x, y: p.y, z: p.z, rot: p.rot, anim: p.anim, seen: Date.now() });
      channel?.send({ type: 'broadcast', event: 'pos', payload: { c: me.character, x: p.x, y: p.y, z: p.z, r: p.rot, a: p.anim } });
      const now = Date.now();
      if (now - hb > 1000 && !hbBusy) {        // salvataggio nel database: 1 volta al secondo
        hb = now; hbBusy = true;
        try { const alive = ok(await sb.rpc('heartbeat', { p_x: p.x, p_y: p.y, p_z: p.z, p_rot: p.rot, p_anim: p.anim }));
          if (!alive) throw Object.assign(new Error('Sessione terminata.'), { status: 401 }); }
        finally { hbBusy = false; }
      }
      return { x: p.x, y: p.y, z: p.z };
    },
    async interact({ to, type, message, x, y, z }) {
      const r = ok(await sb.rpc('do_interact', { p_to: to ?? null, p_type: type, p_message: message ?? null, p_x: x ?? null, p_y: y ?? null, p_z: z ?? null }));
      return r;
    },
    async leave() { await sb.rpc('leave_game'); await sb.auth.signOut(); },
    beacon() {
      if (!accessToken) return;
      fetch(`${cfg.supabaseUrl}/rest/v1/rpc/leave_game`, { method: 'POST', keepalive: true,
        headers: { apikey: cfg.supabaseAnonKey, Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {});
    },
  };
}
