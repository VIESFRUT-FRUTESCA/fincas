// Datos de conexión de la app del celular (Supabase › Project Settings › API Keys).
// La clave pública NO es secreta: sin usuario y contraseña autorizados no deja ver nada (RLS en sql/06_movil.sql).
// Si url queda vacío, la app lee el sincronizador de esta PC (modo prueba, sin login).
window.MOVIL = {
  url: 'https://bezhvlpvovqkhqdjoxvf.supabase.co',
  clave_publica: 'sb_publishable_ZNLt3Lh4dCFnyPmxEaGl_A_O8GWWoeQ',
};
