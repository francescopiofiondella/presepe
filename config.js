// Scegli come funziona il multiplayer:
//   backend: 'node'      -> usa il server Node (npm start), come prima
//   backend: 'supabase'  -> usa Supabase, nessun server tuo (compila i due campi sotto)
export default {
  backend: 'supabase',
  supabaseUrl: 'https://ezqwghakvnvgfiwqhlqz.supabase.co',      // es. https://abcdxyz.supabase.co
  supabaseAnonKey: 'sb_publishable_OMDBybjbLL9fExzoxRsqrQ_JGHMGl1k',  // chiave "Publishable key" (sb_publishable_...) oppure "anon public"; MAI la secret key
};
