/*
  CONFIGURAZIONE DEL DATABASE ONLINE (Supabase).
  Compila i due valori qui sotto dopo aver creato il progetto (vedi README, sezione "Database online").

  SUPABASE_URL  : "Project URL" del progetto, tipo https://abcdefghijk.supabase.co
  SUPABASE_KEY  : la chiave pubblica ("publishable key", comincia con sb_publishable_...;
                  va bene anche la vecchia chiave "anon"). È fatta per stare nel browser:
                  i dati sono protetti dalle regole di sicurezza (RLS) dello schema.sql.
                  Non mettere MAI qui la chiave "secret" o "service_role".

  EMAIL_DOMAIN  : Supabase vuole un'email per ogni account, ma Piazza chiede solo il nome utente.
                  Dietro le quinte usa nomeutente@EMAIL_DOMAIN. Non viene mai inviata nessuna email.
                  Se alla registrazione compare un errore sull'indirizzo, prova un altro dominio.
*/
const SUPABASE_URL = 'https://bujeqoiatddercgihmnt.supabase.co';
const SUPABASE_KEY = 'Isb_publishable_kJgs7zkv9v5uid2wXf1ybw_8d2GvfT0';
const EMAIL_DOMAIN = 'piazza-social.app';
