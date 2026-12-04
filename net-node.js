async function api(path, body) {
  const r = await fetch(path, body ? { method: 'POST', body: JSON.stringify(body) } : undefined);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || 'Errore di rete'), { status: r.status });
  return j;
}
export function create() {
  let token = null;
  return {
    getLobby: () => api('/api/lobby'),
    getMap: () => api('/api/map'),
    async join(nickname, character) { const j = await api('/api/join', { nickname, character }); token = j.token; return j; },
    connect(h) {
      const es = new EventSource(`/api/stream?token=${token}`);
      for (const ev of ['hello', 'state', 'interaction', 'joined', 'left']) es.addEventListener(ev, (e) => h[ev]?.(JSON.parse(e.data)));
      es.onerror = () => { if (es.readyState === EventSource.CLOSED) h.error?.('Sessione terminata.'); };
      return () => es.close();
    },
    move: (p) => api('/api/move', { token, ...p }),
    interact: ({ to, type, message }) => api('/api/interact', { token, to: to ?? null, type, message }),
    leave: () => api('/api/leave', { token }),
    beacon: () => navigator.sendBeacon('/api/leave', JSON.stringify({ token })),
  };
}
