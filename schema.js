/*
  Elenco delle tabelle e delle colonne del database (stessi nomi dello schema logico e di schema.sql).
  Serve alla pagina "Dati" e al caricamento delle tabelle. I dati veri stanno nel database online.
*/
const COLS = {
  utente: ['id_utente', 'username', 'bio', 'avatar_url', 'colore', 'data_iscrizione', 'ultimo_accesso'],
  persona: ['id_utente', 'nome', 'cognome', 'data_nascita'],
  pagina: ['id_utente', 'nome_pagina', 'categoria', 'sito_web'],
  gruppo: ['id_gruppo', 'nome', 'descrizione', 'privato', 'data_creazione', 'id_creatore'],
  post: ['id_post', 'id_autore', 'id_gruppo', 'testo', 'visibilita', 'data_pubblicazione'],
  allegato: ['id_post', 'n_allegato', 'tipo', 'url', 'alt_text'],
  commento: ['id_commento', 'id_post', 'id_autore', 'id_commento_padre', 'testo', 'data_commento'],
  tipo_reazione: ['id_tipo', 'nome', 'emoji'],
  reazione: ['id_utente', 'id_post', 'id_tipo', 'data_reazione'],
  hashtag: ['id_hashtag', 'tag'],
  post_hashtag: ['id_post', 'id_hashtag'],
  segue: ['id_follower', 'id_seguito', 'data_inizio'],
  iscrizione: ['id_utente', 'id_gruppo', 'ruolo', 'data_iscrizione', 'stato'],
  conversazione: ['id_conversazione', 'titolo', 'e_di_gruppo', 'data_creazione', 'id_gruppo'],
  partecipa: ['id_utente', 'id_conversazione', 'data_ingresso'],
  messaggio: ['id_messaggio', 'id_conversazione', 'id_mittente', 'testo', 'data_invio', 'letto'],
  notifica: ['id_notifica', 'id_destinatario', 'tipo', 'testo', 'letta', 'data_creazione']
};
