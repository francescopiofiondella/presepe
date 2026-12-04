// Scegli come funziona il multiplayer:
//   backend: 'node'      -> usa il server Node (npm start), come prima
//   backend: 'supabase'  -> usa Supabase, nessun server tuo (compila i due campi sotto)
export default {
  backend: 'node',
  supabaseUrl: '',      // es. https://abcdxyz.supabase.co
  supabaseAnonKey: '',  // chiave "Publishable key" (sb_publishable_...) oppure "anon public"; MAI la secret key
};
