// Livello di rete: stessa interfaccia, due implementazioni (node | supabase).
import cfg from './config.js';
export async function createNet() {
  if (cfg.backend === 'supabase') return (await import('./net-supabase.js')).create(cfg);
  return (await import('./net-node.js')).create();
}
// Interfaccia:
//   getLobby() -> {players,max,characters[]}      getMap() -> {bound,characters[],points[],interactions[]}
//   join(nick, characterId) -> {slot,character,state[]}
//   connect({hello,state,interaction,joined,left,error}) ; move(p) -> {x,y,z} ; interact({to,type,message,x,y,z})
//   leave() ; beacon()
