-- =====================================================================
--  PIAZZA - schema del database (PostgreSQL su Supabase)
--
--  Come si usa: Supabase -> SQL Editor -> New query -> incolla TUTTO
--  questo file -> Run.
--
--  ATTENZIONE: la parte 0 cancella le tabelle di Piazza se esistono già.
--  Puoi rilanciare lo script per ripartire da zero, ma perdi i dati.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. Pulizia (rende lo script rilanciabile)
-- ---------------------------------------------------------------------
drop trigger if exists on_auth_user_created on auth.users;

drop table if exists
  notifica, messaggio, partecipa, conversazione, iscrizione, segue,
  post_hashtag, hashtag, reazione, tipo_reazione, commento, allegato,
  post, gruppo, pagina, persona, utente
cascade;

drop function if exists handle_new_user() cascade;
drop function if exists crea_chat_gruppo() cascade;
drop function if exists sync_chat_gruppo() cascade;
drop function if exists notifica_richiesta() cascade;
drop function if exists apri_chat(uuid) cascade;
drop function if exists is_member(bigint) cascade;
drop function if exists is_gestore(bigint) cascade;
drop function if exists is_admin(bigint) cascade;
drop function if exists is_partecipante(bigint) cascade;

-- ---------------------------------------------------------------------
-- 1. Tabelle (stesso schema logico del progetto)
--    Le password NON sono qui: le gestisce il servizio di autenticazione
--    di Supabase (auth.users). id_utente coincide con auth.users.id.
-- ---------------------------------------------------------------------

-- Generalizzazione: UTENTE (supertipo) -> PERSONA / PAGINA (sottotipi)
create table utente (
  id_utente       uuid primary key references auth.users (id) on delete cascade,
  username        text not null check (username ~ '^[A-Za-z0-9._]{3,20}$'),
  bio             text,
  avatar_url      text,
  colore          text check (colore ~ '^#[0-9A-Fa-f]{6}$'),
  data_iscrizione date not null default current_date,
  ultimo_accesso  timestamptz
);
create unique index utente_username_unico on utente (lower(username));

create table persona (
  id_utente    uuid primary key references utente (id_utente) on delete cascade,
  nome         text not null,
  cognome      text,
  data_nascita date
);

create table pagina (
  id_utente   uuid primary key references utente (id_utente) on delete cascade,
  nome_pagina text not null,
  categoria   text not null default 'Altro',
  sito_web    text
);

create table gruppo (
  id_gruppo      bigint generated always as identity primary key,
  nome           text not null check (char_length(nome) between 1 and 40),
  descrizione    text,
  privato        boolean not null default false,
  data_creazione date not null default current_date,
  id_creatore    uuid not null references utente (id_utente) on delete cascade
);

create table post (
  id_post            bigint generated always as identity primary key,
  id_autore          uuid not null references utente (id_utente) on delete cascade,
  id_gruppo          bigint references gruppo (id_gruppo) on delete cascade,
  testo              text,
  visibilita         text not null default 'pubblico'
                       check (visibilita in ('pubblico', 'follower', 'gruppo')),
  data_pubblicazione timestamptz not null default now(),
  check (visibilita <> 'gruppo' or id_gruppo is not null)
);

-- Entità debole: esiste solo dentro un post, chiave (id_post, n_allegato)
create table allegato (
  id_post    bigint not null references post (id_post) on delete cascade,
  n_allegato integer not null check (n_allegato > 0),
  tipo       text not null check (tipo in ('foto', 'video')),
  url        text not null,
  alt_text   text,
  primary key (id_post, n_allegato)
);

-- Relazione ricorsiva: un commento può rispondere a un altro commento
create table commento (
  id_commento       bigint generated always as identity primary key,
  id_post           bigint not null references post (id_post) on delete cascade,
  id_autore         uuid not null references utente (id_utente) on delete cascade,
  id_commento_padre bigint references commento (id_commento) on delete cascade,
  testo             text not null check (char_length(testo) between 1 and 500),
  data_commento     timestamptz not null default now()
);

create table tipo_reazione (
  id_tipo integer primary key,
  nome    text not null unique,
  emoji   text not null
);

create table reazione (
  id_utente     uuid not null references utente (id_utente) on delete cascade,
  id_post       bigint not null references post (id_post) on delete cascade,
  id_tipo       integer not null references tipo_reazione (id_tipo),
  data_reazione timestamptz not null default now(),
  primary key (id_utente, id_post)
);

create table hashtag (
  id_hashtag bigint generated always as identity primary key,
  tag        text not null unique
);

-- N:M Post - Hashtag
create table post_hashtag (
  id_post    bigint not null references post (id_post) on delete cascade,
  id_hashtag bigint not null references hashtag (id_hashtag) on delete cascade,
  primary key (id_post, id_hashtag)
);

-- N:M Utente - Utente (ricorsiva)
create table segue (
  id_follower uuid not null references utente (id_utente) on delete cascade,
  id_seguito  uuid not null references utente (id_utente) on delete cascade,
  data_inizio date not null default current_date,
  primary key (id_follower, id_seguito),
  check (id_follower <> id_seguito)
);

-- N:M Utente - Gruppo, con ruolo e stato
create table iscrizione (
  id_utente      uuid not null references utente (id_utente) on delete cascade,
  id_gruppo      bigint not null references gruppo (id_gruppo) on delete cascade,
  ruolo          text not null default 'membro'
                   check (ruolo in ('admin', 'moderatore', 'membro')),
  data_iscrizione date not null default current_date,
  stato          text not null default 'attiva'
                   check (stato in ('attiva', 'in_attesa')),
  primary key (id_utente, id_gruppo)
);

-- Chat singole (id_gruppo nullo) e chat di gruppo (una per gruppo)
create table conversazione (
  id_conversazione bigint generated always as identity primary key,
  titolo           text,
  e_di_gruppo      boolean not null default false,
  data_creazione   timestamptz not null default now(),
  id_gruppo        bigint unique references gruppo (id_gruppo) on delete cascade
);

-- N:M Utente - Conversazione
create table partecipa (
  id_utente        uuid not null references utente (id_utente) on delete cascade,
  id_conversazione bigint not null references conversazione (id_conversazione) on delete cascade,
  data_ingresso    timestamptz not null default now(),
  primary key (id_utente, id_conversazione)
);

create table messaggio (
  id_messaggio     bigint generated always as identity primary key,
  id_conversazione bigint not null references conversazione (id_conversazione) on delete cascade,
  id_mittente      uuid not null references utente (id_utente) on delete cascade,
  testo            text not null check (char_length(testo) between 1 and 1000),
  data_invio       timestamptz not null default now(),
  letto            boolean not null default false
);

create table notifica (
  id_notifica     bigint generated always as identity primary key,
  id_destinatario uuid not null references utente (id_utente) on delete cascade,
  tipo            text not null,
  testo           text not null,
  letta           boolean not null default false,
  data_creazione  timestamptz not null default now()
);

-- Indici sulle chiavi esterne usate più spesso
create index on post (id_autore);
create index on post (id_gruppo);
create index on commento (id_post);
create index on reazione (id_post);
create index on iscrizione (id_gruppo);
create index on segue (id_seguito);
create index on messaggio (id_conversazione);
create index on notifica (id_destinatario);

-- Dati iniziali: le reazioni disponibili
insert into tipo_reazione (id_tipo, nome, emoji) values
  (1, 'Mi piace', '👍'),
  (2, 'Love',     '❤️'),
  (3, 'Ride',     '😂'),
  (4, 'Wow',      '😮');

-- ---------------------------------------------------------------------
-- 2. Funzioni di appoggio per le regole di sicurezza
--    (security definer: leggono le tabelle senza passare dalle regole,
--    così le regole non si richiamano all'infinito)
-- ---------------------------------------------------------------------
create function is_member(g bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from iscrizione
    where id_gruppo = g and id_utente = auth.uid() and stato = 'attiva'
  );
$$;

create function is_gestore(g bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from iscrizione
    where id_gruppo = g and id_utente = auth.uid() and stato = 'attiva'
      and ruolo in ('admin', 'moderatore')
  );
$$;

create function is_admin(g bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from iscrizione
    where id_gruppo = g and id_utente = auth.uid() and stato = 'attiva'
      and ruolo = 'admin'
  );
$$;

create function is_partecipante(c bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from partecipa
    where id_conversazione = c and id_utente = auth.uid()
  );
$$;

-- ---------------------------------------------------------------------
-- 3. Trigger e funzioni che lavorano lato database
-- ---------------------------------------------------------------------

-- 3a. Quando nasce un account (auth.users), crea utente + persona/pagina.
--     Nome utente, nome e tipo arrivano dai dati passati alla registrazione.
create function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  u text := new.raw_user_meta_data ->> 'username';
  t text := coalesce(new.raw_user_meta_data ->> 'tipo', 'persona');
  n text := nullif(trim(coalesce(new.raw_user_meta_data ->> 'nome', '')), '');
  primo text;
begin
  insert into utente (id_utente, username, ultimo_accesso)
  values (new.id, u, now());

  n := coalesce(n, u);
  if t = 'pagina' then
    insert into pagina (id_utente, nome_pagina) values (new.id, n);
  else
    primo := split_part(n, ' ', 1);
    insert into persona (id_utente, nome, cognome)
    values (new.id, primo, nullif(trim(substr(n, length(primo) + 1)), ''));
  end if;
  return new;
end $$;

create trigger on_auth_user_created
after insert on auth.users
for each row execute function handle_new_user();

-- 3b. Ogni gruppo nuovo ha la sua chat di gruppo
create function crea_chat_gruppo() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into conversazione (e_di_gruppo, id_gruppo) values (true, new.id_gruppo);
  return new;
end $$;

create trigger gruppo_chat
after insert on gruppo
for each row execute function crea_chat_gruppo();

-- 3c. I partecipanti della chat di gruppo sono i membri attivi del gruppo
create function sync_chat_gruppo() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  gid bigint;
  uid uuid;
  cid bigint;
  attivo boolean;
begin
  if tg_op = 'DELETE' then
    gid := old.id_gruppo; uid := old.id_utente; attivo := false;
  else
    gid := new.id_gruppo; uid := new.id_utente; attivo := (new.stato = 'attiva');
  end if;

  select id_conversazione into cid from conversazione where id_gruppo = gid;
  if cid is not null then
    if attivo then
      insert into partecipa (id_utente, id_conversazione)
      values (uid, cid) on conflict do nothing;
    else
      delete from partecipa where id_utente = uid and id_conversazione = cid;
    end if;
  end if;

  if tg_op = 'DELETE' then return old; else return new; end if;
end $$;

create trigger iscrizione_sync
after insert or update or delete on iscrizione
for each row execute function sync_chat_gruppo();

-- 3d. Una richiesta di ingresso avvisa gli admin e i moderatori del gruppo
create function notifica_richiesta() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  gnome text;
  uname text;
begin
  if new.stato = 'in_attesa' then
    select nome into gnome from gruppo where id_gruppo = new.id_gruppo;
    select username into uname from utente where id_utente = new.id_utente;
    insert into notifica (id_destinatario, tipo, testo)
    select id_utente, 'gruppo', '@' || uname || ' chiede di entrare nel gruppo ' || gnome || '.'
    from iscrizione
    where id_gruppo = new.id_gruppo and stato = 'attiva' and ruolo in ('admin', 'moderatore');
  end if;
  return new;
end $$;

create trigger iscrizione_richiesta
after insert on iscrizione
for each row execute function notifica_richiesta();

-- 3e. Apre (o ritrova) la chat singola tra l'utente collegato e un altro utente
create function apri_chat(altro uuid) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  me  uuid := auth.uid();
  cid bigint;
begin
  if me is null then raise exception 'Devi accedere'; end if;
  if altro = me then raise exception 'Non puoi scrivere a te stesso'; end if;

  select c.id_conversazione into cid
  from conversazione c
  where not c.e_di_gruppo and c.id_gruppo is null
    and exists (select 1 from partecipa p where p.id_conversazione = c.id_conversazione and p.id_utente = me)
    and exists (select 1 from partecipa p where p.id_conversazione = c.id_conversazione and p.id_utente = altro)
    and (select count(*) from partecipa p where p.id_conversazione = c.id_conversazione) = 2
  limit 1;

  if cid is null then
    insert into conversazione (e_di_gruppo) values (false) returning id_conversazione into cid;
    insert into partecipa (id_utente, id_conversazione) values (me, cid), (altro, cid);
  end if;
  return cid;
end $$;

-- ---------------------------------------------------------------------
-- 4. Permessi di base (chi può toccare quali tabelle)
--    Le regole fini sono nelle policy (parte 5).
-- ---------------------------------------------------------------------
grant usage on schema public to anon, authenticated;
grant select on all tables in schema public to anon, authenticated;
grant insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on function apri_chat(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 5. Row Level Security: ogni riga ha le sue regole di visibilità.
--    La chiave pubblica nel browser è visibile a tutti, ma può fare solo
--    ciò che queste regole permettono.
-- ---------------------------------------------------------------------
alter table utente        enable row level security;
alter table persona       enable row level security;
alter table pagina        enable row level security;
alter table gruppo        enable row level security;
alter table post          enable row level security;
alter table allegato      enable row level security;
alter table commento      enable row level security;
alter table tipo_reazione enable row level security;
alter table reazione      enable row level security;
alter table hashtag       enable row level security;
alter table post_hashtag  enable row level security;
alter table segue         enable row level security;
alter table iscrizione    enable row level security;
alter table conversazione enable row level security;
alter table partecipa     enable row level security;
alter table messaggio     enable row level security;
alter table notifica      enable row level security;

-- Utenti, persone, pagine: pubblici in lettura, ognuno modifica solo il proprio
create policy utente_select on utente for select using (true);
create policy utente_update on utente for update to authenticated
  using (id_utente = auth.uid()) with check (id_utente = auth.uid());

create policy persona_select on persona for select using (true);
create policy persona_update on persona for update to authenticated
  using (id_utente = auth.uid()) with check (id_utente = auth.uid());

create policy pagina_select on pagina for select using (true);
create policy pagina_update on pagina for update to authenticated
  using (id_utente = auth.uid()) with check (id_utente = auth.uid());

create policy tipo_reazione_select on tipo_reazione for select using (true);

-- Gruppi: visibili a tutti; li crea chi è collegato; li modifica un admin
create policy gruppo_select on gruppo for select using (true);
create policy gruppo_insert on gruppo for insert to authenticated
  with check (id_creatore = auth.uid());
create policy gruppo_update on gruppo for update to authenticated
  using (is_admin(id_gruppo)) with check (is_admin(id_gruppo));

-- Post: pubblici per tutti; "follower" solo ai follower; "gruppo" solo ai membri
create policy post_select on post for select using (
  visibilita = 'pubblico'
  or id_autore = auth.uid()
  or (visibilita = 'follower' and exists (
        select 1 from segue s
        where s.id_follower = auth.uid() and s.id_seguito = post.id_autore))
  or (visibilita = 'gruppo' and is_member(id_gruppo))
);
create policy post_insert on post for insert to authenticated
  with check (id_autore = auth.uid() and (id_gruppo is null or is_member(id_gruppo)));
create policy post_delete on post for delete to authenticated
  using (id_autore = auth.uid());

-- Allegati, commenti, reazioni, hashtag dei post: seguono la visibilità del post
create policy allegato_select on allegato for select using (
  exists (select 1 from post p where p.id_post = allegato.id_post));
create policy allegato_insert on allegato for insert to authenticated with check (
  exists (select 1 from post p where p.id_post = allegato.id_post and p.id_autore = auth.uid()));
create policy allegato_delete on allegato for delete to authenticated using (
  exists (select 1 from post p where p.id_post = allegato.id_post and p.id_autore = auth.uid()));

create policy commento_select on commento for select using (
  exists (select 1 from post p where p.id_post = commento.id_post));
create policy commento_insert on commento for insert to authenticated with check (
  id_autore = auth.uid()
  and exists (select 1 from post p where p.id_post = commento.id_post));
create policy commento_delete on commento for delete to authenticated
  using (id_autore = auth.uid());

create policy reazione_select on reazione for select using (
  exists (select 1 from post p where p.id_post = reazione.id_post));
create policy reazione_insert on reazione for insert to authenticated with check (
  id_utente = auth.uid()
  and exists (select 1 from post p where p.id_post = reazione.id_post));
create policy reazione_update on reazione for update to authenticated
  using (id_utente = auth.uid()) with check (id_utente = auth.uid());
create policy reazione_delete on reazione for delete to authenticated
  using (id_utente = auth.uid());

create policy hashtag_select on hashtag for select using (true);
create policy hashtag_insert on hashtag for insert to authenticated with check (true);

create policy post_hashtag_select on post_hashtag for select using (
  exists (select 1 from post p where p.id_post = post_hashtag.id_post));
create policy post_hashtag_insert on post_hashtag for insert to authenticated with check (
  exists (select 1 from post p where p.id_post = post_hashtag.id_post and p.id_autore = auth.uid()));
create policy post_hashtag_delete on post_hashtag for delete to authenticated using (
  exists (select 1 from post p where p.id_post = post_hashtag.id_post and p.id_autore = auth.uid()));

-- Follow: pubblici; ognuno gestisce solo i propri
create policy segue_select on segue for select using (true);
create policy segue_insert on segue for insert to authenticated
  with check (id_follower = auth.uid());
create policy segue_delete on segue for delete to authenticated
  using (id_follower = auth.uid());

-- Iscrizioni ai gruppi
--  - lettura: i membri vedono tutto il gruppo; gli altri vedono solo i gruppi pubblici e la propria riga
create policy iscrizione_select on iscrizione for select using (
  id_utente = auth.uid()
  or is_member(id_gruppo)
  or exists (select 1 from gruppo g where g.id_gruppo = iscrizione.id_gruppo and not g.privato)
);
--  - inserimento: entro da solo in un gruppo pubblico, chiedo di entrare in uno privato,
--    oppure divento admin del gruppo che ho appena creato
create policy iscrizione_insert on iscrizione for insert to authenticated with check (
  id_utente = auth.uid() and (
    (ruolo = 'membro' and stato = 'in_attesa')
    or (ruolo = 'membro' and stato = 'attiva' and exists (
          select 1 from gruppo g where g.id_gruppo = iscrizione.id_gruppo and not g.privato))
    or (ruolo = 'admin' and stato = 'attiva' and exists (
          select 1 from gruppo g where g.id_gruppo = iscrizione.id_gruppo and g.id_creatore = auth.uid()))
  )
);
--  - modifica: l'admin cambia ruoli e accetta; un moderatore può accettare richieste (ruolo membro)
create policy iscrizione_update on iscrizione for update to authenticated
  using (is_admin(id_gruppo) or (is_gestore(id_gruppo) and ruolo = 'membro'))
  with check (is_admin(id_gruppo) or (is_gestore(id_gruppo) and ruolo = 'membro'));
--  - cancellazione: esco io, l'admin rimuove, admin e moderatori rifiutano le richieste
create policy iscrizione_delete on iscrizione for delete to authenticated using (
  id_utente = auth.uid()
  or is_admin(id_gruppo)
  or (is_gestore(id_gruppo) and stato = 'in_attesa')
);

-- Chat: solo i partecipanti. Le righe di conversazione e partecipa le creano
-- i trigger e la funzione apri_chat, quindi qui non ci sono policy di insert.
create policy conversazione_select on conversazione for select using (
  is_partecipante(id_conversazione));
create policy partecipa_select on partecipa for select using (
  id_utente = auth.uid() or is_partecipante(id_conversazione));
create policy messaggio_select on messaggio for select using (
  is_partecipante(id_conversazione));
create policy messaggio_insert on messaggio for insert to authenticated with check (
  id_mittente = auth.uid() and is_partecipante(id_conversazione));

-- Notifiche: le leggo e le segno come lette solo io; chiunque è collegato può inviarne
create policy notifica_select on notifica for select using (id_destinatario = auth.uid());
create policy notifica_insert on notifica for insert to authenticated with check (true);
create policy notifica_update on notifica for update to authenticated
  using (id_destinatario = auth.uid()) with check (id_destinatario = auth.uid());

-- ---------------------------------------------------------------------
-- 6. Foto e video: bucket "media" (pubblico in lettura)
--    Ognuno può caricare e cancellare solo nella propria cartella (id utente).
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('media', 'media', true)
on conflict (id) do nothing;

drop policy if exists media_lettura on storage.objects;
drop policy if exists media_caricamento on storage.objects;
drop policy if exists media_cancellazione on storage.objects;

create policy media_lettura on storage.objects for select
  using (bucket_id = 'media');
create policy media_caricamento on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);
create policy media_cancellazione on storage.objects for delete to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);

-- ---------------------------------------------------------------------
-- 7. Realtime: l'app si aggiorna da sola quando cambiano i dati
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'utente', 'persona', 'pagina', 'gruppo', 'post', 'allegato', 'commento',
    'reazione', 'hashtag', 'post_hashtag', 'segue', 'iscrizione',
    'conversazione', 'partecipa', 'messaggio', 'notifica'
  ] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception
      when duplicate_object then null;
      when undefined_object then null;
    end;
  end loop;
end $$;
