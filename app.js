'use strict';

/* ---------- Metadati: come ogni tabella si colloca nell'E/R ---------- */
const META = {
  utente: { pk: ['id_utente'], tipo: 'Entità (supertipo della generalizzazione)' },
  persona: { pk: ['id_utente'], tipo: 'Sottotipo di Utente' },
  pagina: { pk: ['id_utente'], tipo: 'Sottotipo di Utente' },
  gruppo: { pk: ['id_gruppo'], tipo: 'Entità' },
  post: { pk: ['id_post'], tipo: 'Entità' },
  allegato: { pk: ['id_post', 'n_allegato'], tipo: 'Entità debole (dipende da Post)' },
  commento: { pk: ['id_commento'], tipo: 'Entità con relazione ricorsiva (risposte)' },
  tipo_reazione: { pk: ['id_tipo'], tipo: 'Entità' },
  reazione: { pk: ['id_utente', 'id_post'], tipo: 'Relazione Utente–Post con attributi' },
  hashtag: { pk: ['id_hashtag'], tipo: 'Entità' },
  post_hashtag: { pk: ['id_post', 'id_hashtag'], tipo: 'Tabella ponte N:M Post–Hashtag' },
  segue: { pk: ['id_follower', 'id_seguito'], tipo: 'Tabella ponte N:M Utente–Utente (ricorsiva)' },
  iscrizione: { pk: ['id_utente', 'id_gruppo'], tipo: 'Tabella ponte N:M Utente–Gruppo (con ruolo e stato)' },
  conversazione: { pk: ['id_conversazione'], tipo: 'Entità (chat singole e chat di gruppo)' },
  partecipa: { pk: ['id_utente', 'id_conversazione'], tipo: 'Tabella ponte N:M Utente–Conversazione' },
  messaggio: { pk: ['id_messaggio'], tipo: 'Entità' },
  notifica: { pk: ['id_notifica'], tipo: 'Entità' }
};
const PK = Object.fromEntries(Object.entries(META).map(([k, v]) => [k, v.pk]));

/* ---------- Stato ---------- */
const view = document.getElementById('view');
let sb = null;            // client del database online
let ME = null;            // id (uuid) dell'utente collegato, oppure null per gli ospiti
let DB = Object.fromEntries(Object.keys(COLS).map(k => [k, []]));   // copia locale delle tabelle, riletta dal database
let replyTo = null;       // commento a cui si sta rispondendo
let lastPath = '';

const CONFIG_OK = typeof SUPABASE_URL === 'string' && typeof SUPABASE_KEY === 'string' &&
  /^https:\/\/[a-z0-9-]+\.supabase\.[a-z]+\/?$/.test(SUPABASE_URL.trim()) &&
  SUPABASE_KEY.trim().length > 20 && !/INCOLLA/i.test(SUPABASE_URL + SUPABASE_KEY);

/* ---------- Utilità ---------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const byDesc = k => (a, b) => String(b[k]).localeCompare(String(a[k]));
const byAsc = k => (a, b) => String(a[k]).localeCompare(String(b[k]));
const nowISO = () => new Date().toISOString();
const oggi = () => nowISO().slice(0, 10);
const fmt = d => { const x = new Date(d); return x.toLocaleDateString('it-IT', { day: 'numeric', month: 'short' }) + ', ' + x.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }); };
const fmtD = d => new Date(d).toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });
const plural = (n, s, p) => n + ' ' + (n === 1 ? s : p);
const emailDi = un => un.toLowerCase() + '@' + EMAIL_DOMAIN;
const q = async p => { const { data, error } = await p; if (error) throw error; return data; };
const erroreMsg = e => (e && (e.message || e.error_description)) || 'Operazione non riuscita. Riprova.';

function avviso(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(avviso.t);
  avviso.t = setTimeout(() => { t.hidden = true; }, 6000);
}
function setErr(msg) { const e = document.getElementById('err'); if (e) e.textContent = msg; else avviso(msg); }

const pubUrl = path => sb.storage.from('media').getPublicUrl(path).data.publicUrl;
const pathDaUrl = url => {
  const k = '/object/public/media/', i = String(url || '').indexOf(k);
  return i < 0 ? null : decodeURIComponent(url.slice(i + k.length).split('?')[0]);
};
const estensione = f => ((f.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5)) || 'bin';
async function caricaFile(f, prefisso) {
  const path = `${ME}/${prefisso}${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${estensione(f)}`;
  await q(sb.storage.from('media').upload(path, f, { contentType: f.type || undefined, upsert: false }));
  return path;
}

/* ---------- Dati: lettura dal database online ---------- */
async function fetchAll(t) {
  const out = [], pk = PK[t][0];
  for (let from = 0; ; from += 1000) {
    const rows = await q(sb.from(t).select('*').order(pk).range(from, from + 999));
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}
async function loadAll(tabelle) {
  const ts = tabelle || Object.keys(COLS);
  const res = await Promise.all(ts.map(fetchAll));
  ts.forEach((t, i) => { DB[t] = res[i]; });
}

/* ---------- Aggiornamenti in tempo reale e "online ora" ---------- */
let canale = null, onlineIds = new Set(), timer = null;
const sporche = new Set();

function avviaRealtime() {
  if (canale) { try { sb.removeChannel(canale); } catch (e) { /* ignora */ } canale = null; }
  const key = ME || 'ospite-' + Math.random().toString(36).slice(2, 10);
  canale = sb.channel('piazza', { config: { presence: { key } } });
  canale
    .on('postgres_changes', { event: '*', schema: 'public' }, p => { if (COLS[p.table]) { sporche.add(p.table); pianifica(); } })
    .on('presence', { event: 'sync' }, () => { onlineIds = new Set(Object.keys(canale.presenceState())); aggiornaSoft(); })
    .subscribe(async st => { if (st === 'SUBSCRIBED') { try { await canale.track({ t: Date.now() }); } catch (e) { /* ignora */ } } });
}

function pianifica() {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    const t = [...sporche]; sporche.clear();
    try { await loadAll(t); aggiornaSoft(); } catch (e) { /* ci riproverà al prossimo evento */ }
  }, 400);
}

// Ridisegna la pagina senza interrompere chi sta scrivendo.
function aggiornaSoft() {
  const a = document.activeElement;
  const f = document.getElementById('files');
  if ((a && a.tagName === 'TEXTAREA' && a.value) || (f && f.files && f.files.length)) { updateBadge(); return; }
  const id = a && a.id, val = a && a.type !== 'file' && 'value' in a ? a.value : null;
  render(true);
  if (id && val !== null) { const n = document.getElementById(id); if (n) { n.value = val; try { n.focus(); } catch (e) { /* ignora */ } } }
}

/* ---------- Accesso alle tabelle in memoria ---------- */
const COLORS = ['#2845D6', '#0B7A69', '#B4308B', '#B04A06', '#5B3FD1', '#1B7F3B', '#A8321F', '#0B6BA8'];
const getU = id => DB.utente.find(u => u.id_utente === id);
const persona = id => DB.persona.find(p => p.id_utente === id);
const pagina = id => DB.pagina.find(p => p.id_utente === id);
const nome = id => {
  const p = persona(id); if (p) return [p.nome, p.cognome].filter(Boolean).join(' ');
  const g = pagina(id); if (g) return g.nome_pagina;
  const u = getU(id); return u ? u.username : 'Utente';
};
const inkOn = hex => { const n = parseInt(hex.slice(1), 16); return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) > 150 ? '#0F1B33' : '#fff'; };
const colorOf = id => {
  const u = getU(id); if (u && u.colore) return u.colore;
  let s = 0; for (const ch of String(id)) s += ch.charCodeAt(0);
  return COLORS[s % COLORS.length];
};
const av = (id, size = 40) => {
  const w = nome(id).split(' ').filter(Boolean);
  const ini = (w.length > 1 ? w[0][0] + w[1][0] : (w[0] || '?').slice(0, 2)).toUpperCase();
  const u = getU(id), bg = colorOf(id);
  const img = u && u.avatar_url ? `<img src="${esc(u.avatar_url)}" alt="" loading="lazy" onerror="this.remove()">` : '';
  return `<span class="av ${pagina(id) ? 'sq' : ''}" style="--s:${size}px;background:${bg};color:${inkOn(bg)}" aria-hidden="true">${esc(ini)}${img}</span>`;
};
const online = u => !!u && onlineIds.has(u.id_utente);
const ultimoAcc = u => online(u) ? 'online ora' : (u && u.ultimo_accesso ? 'ultimo accesso ' + fmt(u.ultimo_accesso) : 'mai collegato');

const segue = (a, b) => DB.segue.some(s => s.id_follower === a && s.id_seguito === b);
const iscr = (u, g) => DB.iscrizione.find(i => i.id_utente === u && i.id_gruppo === g);
const iscritto = (u, g) => { const i = iscr(u, g); return !!i && i.stato === 'attiva'; };
const inAttesa = (u, g) => { const i = iscr(u, g); return !!i && i.stato === 'in_attesa'; };
const ruoloIn = (u, g) => { const i = iscr(u, g); return i && i.stato === 'attiva' ? i.ruolo : null; };
const gestore = (u, g) => ['admin', 'moderatore'].includes(ruoloIn(u, g));
const nSoci = g => DB.iscrizione.filter(i => i.id_gruppo === g && i.stato === 'attiva').length;
// Chi può vedere cosa lo decide il database (regole RLS): qui arrivano già solo le righe visibili.
const visibile = () => true;
const tagsOf = id => DB.post_hashtag.filter(x => x.id_post === id).map(x => DB.hashtag.find(h => h.id_hashtag === x.id_hashtag)).filter(Boolean);
const reazioniOf = id => DB.reazione.filter(r => r.id_post === id);
const commentiOf = id => DB.commento.filter(c => c.id_post === id);

async function notificaA(lista) {
  const righe = lista.filter(([dest]) => dest && dest !== ME).map(([id_destinatario, tipo, testo]) => ({ id_destinatario, tipo, testo }));
  if (righe.length) await q(sb.from('notifica').insert(righe));
}

/* ---------- Pezzi di interfaccia ---------- */
function allegatiHTML(id) {
  const a = DB.allegato.filter(x => x.id_post === id).sort((x, y) => x.n_allegato - y.n_allegato);
  if (!a.length) return '';
  return `<div class="media n${Math.min(a.length, 3)}">` + a.map(x => x.tipo === 'video'
    ? `<figure class="ph up"><video src="${esc(x.url)}" controls playsinline preload="metadata" aria-label="${esc(x.alt_text || 'Video')}"></video></figure>`
    : `<figure class="ph up"><img src="${esc(x.url)}" alt="${esc(x.alt_text || 'Foto')}" loading="lazy"></figure>`
  ).join('') + '</div>';
}

function reactSummary(id) {
  const r = reazioniOf(id);
  return DB.tipo_reazione
    .map(t => ({ t, n: r.filter(x => x.id_tipo === t.id_tipo).length })).filter(x => x.n)
    .map(x => `<span title="${esc(x.t.nome)}">${x.t.emoji} ${x.n}</span>`).join('');
}

function postHTML(p) {
  const g = p.id_gruppo ? DB.gruppo.find(x => x.id_gruppo === p.id_gruppo) : null;
  const n = commentiOf(p.id_post).length;
  const tags = tagsOf(p.id_post);
  const vis = p.visibilita === 'follower' ? 'Solo follower' : p.visibilita === 'gruppo' ? 'Solo gruppo' : '';
  return `<article class="post">
    <a href="#/utente/${p.id_autore}" aria-label="Profilo di ${esc(nome(p.id_autore))}">${av(p.id_autore, 44)}</a>
    <div class="pb">
      <header><a href="#/utente/${p.id_autore}" class="nm">${esc(nome(p.id_autore))}</a>
        <span class="mu">@${esc((getU(p.id_autore) || {}).username)}</span>
        <time class="mu" datetime="${esc(p.data_pubblicazione)}">${fmt(p.data_pubblicazione)}</time>
        ${vis ? `<span class="chip">${vis}</span>` : ''}</header>
      ${g ? `<a class="grp" href="#/gruppo/${g.id_gruppo}">in ${esc(g.nome)}</a>` : ''}
      ${p.testo ? `<p class="tx">${esc(p.testo)}</p>` : ''}
      ${allegatiHTML(p.id_post)}
      ${tags.length ? `<div class="tags">${tags.map(h => `<a href="#/tag/${h.id_hashtag}">#${esc(h.tag)}</a>`).join('')}</div>` : ''}
      <footer><a href="#/post/${p.id_post}">${reactSummary(p.id_post) || 'Reagisci'} <span>${plural(n, 'commento', 'commenti')}</span></a></footer>
    </div></article>`;
}

const feedOf = posts => posts.length
  ? `<section class="feed">${posts.map(postHTML).join('')}</section>`
  : '<p class="mu empty">Nessun post da mostrare.</p>';

const rowUtente = u => `<li><a class="rl" href="#/utente/${u.id_utente}">${av(u.id_utente, 44)}
  <span class="t"><b>${esc(nome(u.id_utente))}</b><span class="s">@${esc(u.username)}${u.bio ? ' · ' + esc(u.bio) : ''}</span></span>
  ${pagina(u.id_utente) ? '<span class="chip">Pagina</span>' : ''}</a></li>`;

const rowGruppo = g => `<li><a class="rl" href="#/gruppo/${g.id_gruppo}"><span class="t"><b>${esc(g.nome)}</b>
  <span class="s">${plural(nSoci(g.id_gruppo), 'membro', 'membri')}${g.descrizione ? ' · ' + esc(g.descrizione) : ''}</span></span>
  <span class="chip">${ME && inAttesa(ME, g.id_gruppo) ? 'Richiesta inviata' : g.privato ? 'Privato' : 'Pubblico'}</span></a></li>`;

const vNotFound = () => '<h1>Pagina non trovata</h1><p class="mu">Il contenuto che cerchi non esiste o non è visibile. Torna alla <a class="lk" href="#/">Home</a>.</p>';
const promptEntra = testo => `<p class="mu empty">${testo} <a class="lk" href="#/entra">Entra</a> oppure <a class="lk" href="#/registrati">crea un account</a>.</p>`;

function composeHTML(gid) {
  const miei = DB.gruppo.filter(g => iscritto(ME, g.id_gruppo));
  const sel = gid ? '' : `<label class="sr" for="vis">Chi può vederlo</label><select id="vis"><option value="pubblico">Pubblico</option><option value="follower">Solo follower</option>${miei.map(g => `<option value="g:${g.id_gruppo}">Nel gruppo ${esc(g.nome)}</option>`).join('')}</select>`;
  return `<form class="compose" data-act="post" ${gid ? `data-g="${gid}"` : ''}>${av(ME, 40)}
    <div><label class="sr" for="txt">Nuovo post</label>
      <textarea id="txt" rows="2" maxlength="500" placeholder="Cosa vuoi condividere? Usa #hashtag per classificare il post"></textarea>
      <div class="mu" id="sel"></div><div class="err" id="err" role="alert"></div>
      <div class="row"><div class="tools2"><input id="files" class="sr" type="file" accept="image/*,video/*" multiple><label class="btn ghost" for="files">Foto o video</label>${sel}</div>
        <button class="btn">Pubblica</button></div></div></form>`;
}

/* ---------- Configurazione, accesso e registrazione ---------- */
const vSetup = () => `<div class="setup"><h1>Collega il database online</h1>
  <p>Piazza salva i dati in un database online gratuito (Supabase), così chiunque abbia il link vede e partecipa. Manca ancora la configurazione:</p>
  <ol>
    <li>Crea un progetto gratuito su <b>supabase.com</b>.</li>
    <li>Apri <b>SQL Editor</b>, incolla tutto il file <code>schema.sql</code> e premi <b>Run</b>.</li>
    <li>In <b>Authentication → Providers → Email</b> disattiva <b>Confirm email</b>.</li>
    <li>In <b>Settings → API Keys</b> copia il <b>Project URL</b> e la <b>publishable key</b> dentro <code>config.js</code>.</li>
    <li>Ricarica questa pagina.</li>
  </ol><p class="mu">Le istruzioni complete sono nel README.</p></div>`;

const vErroreConnessione = e => `<div class="setup"><h1>Non riesco a collegarmi al database</h1>
  <p class="mu">${esc(erroreMsg(e))}</p>
  <ul>
    <li>Un progetto Supabase gratuito va in <b>pausa dopo 7 giorni senza attività</b>: riattivalo dalla dashboard.</li>
    <li>Controlla <code>SUPABASE_URL</code> e <code>SUPABASE_KEY</code> in <code>config.js</code>.</li>
    <li>Hai eseguito <code>schema.sql</code> nello SQL Editor? Se le tabelle non esistono compare un errore del tipo "relation does not exist".</li>
  </ul><p><button type="button" class="btn" data-act="riprova">Riprova</button></p></div>`;

function vAuth(reg) {
  return `<div class="auth"><h1>${reg ? 'Crea il tuo account' : 'Entra in Piazza'}</h1>
  <form class="authf" data-act="${reg ? 'register' : 'login'}">
    <label for="u">Nome utente</label><input id="u" type="text" autocomplete="username" autocapitalize="none" spellcheck="false">
    <label for="p">Password</label><input id="p" type="password" autocomplete="${reg ? 'new-password' : 'current-password'}">
    ${reg ? `<label for="dn">Nome da mostrare (facoltativo)</label><input id="dn" type="text" maxlength="40" placeholder="Ad esempio Mario Rossi">
    <label for="tp">Tipo di account</label><select id="tp"><option value="persona">Persona</option><option value="pagina">Pagina (negozio, associazione…)</option></select>` : ''}
    <div class="err" id="err" role="alert"></div>
    <button class="btn">${reg ? 'Crea account' : 'Entra'}</button>
  </form>
  <p class="mu">${reg ? 'Hai già un account? <a class="lk" href="#/entra">Entra</a>' : 'Non hai un account? <a class="lk" href="#/registrati">Creane uno</a>'}</p>
  ${reg ? '<p class="mu">Basta un nome utente (lettere, numeri, punto o trattino basso) e una password di almeno 6 caratteri. Foto e descrizione le aggiungi dopo dal tuo profilo.</p>' : ''}</div>`;
}

function erroreAuth(e) {
  const m = String(e && e.message || ''), c = e && (e.code || e.error_code);
  if (c === 'email_address_invalid' || /email.*invalid/i.test(m)) return 'Il servizio ha rifiutato l’indirizzo tecnico creato dal nome utente: cambia EMAIL_DOMAIN in config.js (vedi README).';
  if (c === 'user_already_exists' || /already registered/i.test(m)) return 'Questo nome utente è già preso: provane un altro.';
  if (c === 'weak_password' || /password/i.test(m) && /least|short|weak/i.test(m)) return 'La password è troppo debole: usa almeno 6 caratteri.';
  if (c === 'invalid_credentials' || /invalid login/i.test(m)) return 'Nome utente o password non corretti.';
  if (c === 'email_not_confirmed' || /not confirmed/i.test(m)) return 'Il progetto richiede la conferma via email: in Supabase disattiva “Confirm email” (vedi README).';
  if (c === 'over_request_rate_limit' || c === 'over_email_send_rate_limit' || /rate limit/i.test(m)) return 'Troppi tentativi ravvicinati: aspetta qualche minuto e riprova.';
  if (c === 'signup_disabled' || c === 'email_provider_disabled') return 'Le registrazioni con email e password sono disattivate nel progetto Supabase.';
  if (/Database error saving new user/i.test(m)) return 'Non è stato possibile creare l’account: il nome utente potrebbe essere già preso o non valido.';
  return erroreMsg(e);
}

async function dopoAccesso() {
  await loadAll();
  avviaRealtime();
  location.hash = '#/';
  render();
}

async function login() {
  const un = document.getElementById('u').value.trim(), pw = document.getElementById('p').value;
  if (!un || !pw) return setErr('Scrivi nome utente e password.');
  try {
    const { data, error } = await sb.auth.signInWithPassword({ email: emailDi(un), password: pw });
    if (error) return setErr(erroreAuth(error));
    ME = data.user.id;
    await q(sb.from('utente').update({ ultimo_accesso: nowISO() }).eq('id_utente', ME));
    await dopoAccesso();
  } catch (e) { setErr(erroreAuth(e)); }
}

async function registra() {
  const un = document.getElementById('u').value.trim(), pw = document.getElementById('p').value;
  const dn = document.getElementById('dn').value.trim(), tp = document.getElementById('tp').value;
  if (!/^[A-Za-z0-9._]{3,20}$/.test(un)) return setErr('Il nome utente deve avere da 3 a 20 caratteri: lettere, numeri, punto o trattino basso.');
  if (pw.length < 6) return setErr('La password deve avere almeno 6 caratteri.');
  try {
    await loadAll(['utente']);
    if (DB.utente.some(x => x.username.toLowerCase() === un.toLowerCase())) return setErr('Questo nome utente è già preso: provane un altro.');
    const { data, error } = await sb.auth.signUp({ email: emailDi(un), password: pw, options: { data: { username: un, nome: dn, tipo: tp } } });
    if (error) return setErr(erroreAuth(error));
    if (!data.session) return setErr('Account creato, ma il progetto richiede la conferma via email: in Supabase disattiva “Confirm email” (vedi README) e poi entra.');
    ME = data.user.id;
    await dopoAccesso();
  } catch (e) { setErr(erroreAuth(e)); }
}

async function esci() {
  try { await sb.auth.signOut(); } catch (e) { /* esce comunque */ }
  ME = null;
  try { await loadAll(); } catch (e) { /* ignora */ }
  avviaRealtime();
  location.hash = '#/';
  render();
}

/* ---------- Pagine ---------- */
function vFeed() {
  const posts = DB.post.slice().sort(byDesc('data_pubblicazione'));
  return `<h1>Home</h1>${ME ? composeHTML() : promptEntra('Stai guardando come ospite: per pubblicare, commentare e reagire serve un account.')}
  ${posts.length ? feedOf(posts) : '<p class="mu empty">Non c’è ancora nessun post. Scrivi il primo qui sopra, oppure cerca qualcuno da seguire.</p>'}`;
}

function vPost(id) {
  const p = DB.post.find(x => x.id_post === id);
  if (!p) return vNotFound();
  const mine = ME && DB.reazione.find(r => r.id_post === id && r.id_utente === ME);
  const r = reazioniOf(id);
  const bar = DB.tipo_reazione.map(t => {
    const on = mine && mine.id_tipo === t.id_tipo;
    return `<button class="rx ${on ? 'on' : ''}" data-act="react" data-p="${id}" data-t="${t.id_tipo}" aria-pressed="${!!on}" title="${esc(t.nome)}">${t.emoji} <span>${r.filter(x => x.id_tipo === t.id_tipo).length}</span></button>`;
  }).join('');
  const all = commentiOf(id);
  const thread = parent => {
    const kids = all.filter(c => (c.id_commento_padre ?? null) === parent).sort(byAsc('data_commento'));
    return kids.map(c => `<li class="cm"><div class="cmh">${av(c.id_autore, 28)}<a class="nm" href="#/utente/${c.id_autore}">${esc(nome(c.id_autore))}</a><time class="mu">${fmt(c.data_commento)}</time></div>
      <p class="tx">${esc(c.testo)}</p>${ME ? `<button type="button" class="lnk" data-act="rispondi" data-c="${c.id_commento}">Rispondi</button>` : ''}
      ${all.some(x => x.id_commento_padre === c.id_commento) ? `<ul class="th">${thread(c.id_commento)}</ul>` : ''}</li>`).join('');
  };
  const dest = replyTo && all.find(c => c.id_commento === replyTo);
  return `<p><a class="lk" href="#/">Indietro</a></p><h1>Post</h1>${postHTML(p)}
  <div class="rxbar" role="group" aria-label="Reazioni">${bar}
    ${p.id_autore === ME ? `<button type="button" class="lnk del" data-act="elimina" data-p="${id}">Elimina post</button>` : ''}</div>
  <h2>${plural(all.length, 'commento', 'commenti')}</h2>
  ${all.length ? `<ul class="list th0">${thread(null)}</ul>` : '<p class="mu">Ancora nessun commento.</p>'}
  ${ME ? `<form class="cform" data-act="commenta" data-p="${id}">
    <input type="hidden" id="padre" value="${dest ? dest.id_commento : ''}">
    <div class="mu" id="rt" ${dest ? '' : 'hidden'}>${dest ? `Risposta a ${esc(nome(dest.id_autore))} · <button type="button" class="lnk" data-act="annulla">Annulla</button>` : ''}</div>
    <label class="sr" for="ct">Il tuo commento</label>
    <textarea id="ct" rows="2" maxlength="280" placeholder="Scrivi un commento"></textarea>
    <div class="err" id="err" role="alert"></div>
    <button class="btn">Commenta</button></form>` : promptEntra('Per commentare e reagire serve un account.')}`;
}

function vCerca(qs) {
  const qq = qs.get('q') || '', t = qs.get('t') || 'utenti';
  const tabs = [['utenti', 'Persone e pagine'], ['hashtag', 'Hashtag'], ['gruppi', 'Gruppi'], ['post', 'Post']];
  return `<h1>Cerca</h1><label class="sr" for="q">Cerca</label>
  <input id="q" type="search" placeholder="Cerca persone, hashtag, gruppi o post" value="${esc(qq)}" autocomplete="off">
  <div class="seg" role="group" aria-label="Cosa cercare">${tabs.map(([k, l]) => `<button type="button" data-act="tab" data-t="${k}" aria-pressed="${k === t}">${l}</button>`).join('')}</div>
  <div id="ris" aria-live="polite"></div>`;
}

function runSearch() {
  const qq = document.getElementById('q').value.trim().toLowerCase().replace(/^#/, '');
  const t = document.querySelector('.seg [aria-pressed="true"]').dataset.t;
  let list = [], html = '';
  if (t === 'utenti') list = DB.utente.filter(u => u.id_utente !== ME && (!qq || (u.username + ' ' + nome(u.id_utente)).toLowerCase().includes(qq))).map(rowUtente);
  if (t === 'hashtag') {
    list = DB.hashtag.map(h => ({ h, n: DB.post_hashtag.filter(x => x.id_hashtag === h.id_hashtag).length }))
      .filter(x => !qq || x.h.tag.includes(qq)).sort((a, b) => b.n - a.n)
      .map(x => `<li><a class="rl" href="#/tag/${x.h.id_hashtag}"><span class="t"><b>#${esc(x.h.tag)}</b></span><span class="chip">${plural(x.n, 'post', 'post')}</span></a></li>`);
  }
  if (t === 'gruppi') list = DB.gruppo.filter(g => !qq || (g.nome + ' ' + (g.descrizione || '')).toLowerCase().includes(qq)).map(rowGruppo);
  if (t === 'post') {
    const posts = DB.post.filter(p => !qq || (p.testo || '').toLowerCase().includes(qq)).sort(byDesc('data_pubblicazione'));
    html = posts.length ? feedOf(posts) : '';
  } else html = list.length ? `<ul class="list">${list.join('')}</ul>` : '';
  if (!html) html = qq ? `<p class="mu empty">Nessun risultato per “${esc(qq)}”. Prova con un’altra parola o cambia categoria.</p>` : '<p class="mu empty">Non c’è ancora niente da mostrare: crea contenuti o invita altre persone a registrarsi.</p>';
  document.getElementById('ris').innerHTML = html;
  history.replaceState(null, '', '#/cerca?q=' + encodeURIComponent(qq) + '&t=' + t);
}

function vTag(id) {
  const h = DB.hashtag.find(x => x.id_hashtag === id);
  if (!h) return vNotFound();
  const ids = new Set(DB.post_hashtag.filter(x => x.id_hashtag === id).map(x => x.id_post));
  const posts = DB.post.filter(p => ids.has(p.id_post)).sort(byDesc('data_pubblicazione'));
  return `<p><a class="lk" href="#/cerca?t=hashtag">Tutti gli hashtag</a></p><h1>#${esc(h.tag)}</h1>${feedOf(posts)}`;
}

function vUtente(id) {
  const u = getU(id);
  if (!u) return vNotFound();
  const pe = persona(id), pg = pagina(id);
  const posts = DB.post.filter(p => p.id_autore === id).sort(byDesc('data_pubblicazione'));
  const gr = DB.iscrizione.filter(i => i.id_utente === id && i.stato === 'attiva').map(i => DB.gruppo.find(g => g.id_gruppo === i.id_gruppo)).filter(Boolean);
  const nF = DB.segue.filter(s => s.id_seguito === id).length, nS = DB.segue.filter(s => s.id_follower === id).length;
  const lo = ME && segue(ME, id);
  const extra = pe ? `Persona${pe.data_nascita ? ' · nato/a il ' + fmtD(pe.data_nascita) : ''}` : pg ? `Pagina · ${esc(pg.categoria)}${pg.sito_web ? ' · ' + esc(pg.sito_web) : ''}` : '';
  const azioni = id === ME
    ? `<a class="btn ghost" href="#/modifica">Modifica profilo</a> <button type="button" class="btn ghost" data-act="esci">Esci</button>`
    : !ME ? '<a class="btn" href="#/entra">Entra per seguire o scrivere</a>'
      : `<button class="btn ${lo ? 'ghost' : ''}" data-act="segui" data-u="${id}">${lo ? 'Smetti di seguire' : 'Segui'}</button> <button type="button" class="btn ghost" data-act="dm" data-u="${id}">Scrivi un messaggio</button>`;
  return `<div class="prof">${av(id, 72)}<div><h1>${esc(nome(id))}</h1><div class="mu">@${esc(u.username)} · iscritto dal ${fmtD(u.data_iscrizione)}</div>
    <div class="mu ${online(u) ? 'live' : ''}">${ultimoAcc(u)}</div></div></div>
  ${u.bio ? `<p class="tx">${esc(u.bio)}</p>` : ''}<p class="mu">${extra}</p>
  <div class="stats"><span><b>${posts.length}</b> post</span><span><b>${nF}</b> follower</span><span><b>${nS}</b> seguiti</span></div>
  <div class="acts">${azioni}</div>
  ${gr.length ? `<h2>Gruppi</h2><ul class="list">${gr.map(rowGruppo).join('')}</ul>` : ''}
  <h2>Post</h2>${feedOf(posts)}`;
}

function vModifica() {
  const u = getU(ME), pe = persona(ME), pg = pagina(ME);
  if (!u) return vNotFound();
  const campi = pe
    ? `<label for="f1">Nome</label><input id="f1" type="text" maxlength="40" value="${esc(pe.nome)}">
       <label for="f2">Cognome (facoltativo)</label><input id="f2" type="text" maxlength="40" value="${esc(pe.cognome || '')}">
       <label for="f3">Data di nascita (facoltativa)</label><input id="f3" type="date" value="${esc(pe.data_nascita || '')}">`
    : `<label for="f1">Nome della pagina</label><input id="f1" type="text" maxlength="40" value="${esc(pg ? pg.nome_pagina : '')}">
       <label for="f2">Categoria</label><input id="f2" type="text" maxlength="40" value="${esc(pg ? pg.categoria : 'Altro')}">
       <label for="f3">Sito web (facoltativo)</label><input id="f3" type="text" maxlength="80" value="${esc(pg && pg.sito_web || '')}">`;
  return `<p><a class="lk" href="#/utente/${ME}">Indietro</a></p><h1>Modifica profilo</h1>
  <form class="authf" data-act="salva-profilo">
    ${campi}
    <label for="bio">Descrizione</label><textarea id="bio" rows="3" maxlength="160" placeholder="Racconta qualcosa di te">${esc(u.bio || '')}</textarea>
    <label for="avf">Foto profilo</label><input id="avf" type="file" accept="image/*">
    <label for="col">Colore del profilo</label>
    <div class="colorrow"><input id="col" type="color" value="${esc(u.colore || colorOf(ME))}"><span class="mu">Usato per l’avatar quando non c’è una foto.</span></div>
    <div class="err" id="err" role="alert"></div>
    <button class="btn">Salva</button></form>`;
}

/* ---- Gruppi ---- */
function vGruppi() {
  const miei = DB.gruppo.filter(g => ME && iscritto(ME, g.id_gruppo)), altri = DB.gruppo.filter(g => !(ME && iscritto(ME, g.id_gruppo)));
  return `<h1>Gruppi</h1><p>${ME ? '<a class="btn" href="#/gruppi/nuovo">Crea un gruppo</a>' : promptEntra('Per creare un gruppo o entrare serve un account.')}</p>
  ${ME ? `<h2>I tuoi gruppi</h2>${miei.length ? `<ul class="list">${miei.map(rowGruppo).join('')}</ul>` : '<p class="mu empty">Non fai ancora parte di nessun gruppo.</p>'}` : ''}
  <h2>${ME ? 'Da scoprire' : 'Tutti i gruppi'}</h2>${altri.length ? `<ul class="list">${altri.map(rowGruppo).join('')}</ul>` : `<p class="mu empty">${DB.gruppo.length ? 'Fai già parte di tutti i gruppi.' : 'Non ci sono ancora gruppi: crea il primo.'}</p>`}`;
}

function vNuovoGruppo() {
  return `<p><a class="lk" href="#/gruppi">Indietro</a></p><h1>Crea un gruppo</h1>
  <form class="authf" data-act="crea-gruppo">
    <label for="gn">Nome del gruppo</label><input id="gn" type="text" maxlength="40">
    <label for="gd">Descrizione (facoltativa)</label><textarea id="gd" rows="2" maxlength="120"></textarea>
    <label class="chk"><input id="gp" type="checkbox"> Gruppo privato: chi vuole entrare deve essere accettato da un admin o un moderatore</label>
    <div class="err" id="err" role="alert"></div>
    <button class="btn">Crea gruppo</button></form>`;
}

function chatHTML(c) {
  const msgs = DB.messaggio.filter(m => m.id_conversazione === c.id_conversazione).sort(byAsc('data_invio'));
  return `<div class="chat">${msgs.map(m => `<div class="bub ${m.id_mittente === ME ? 'me' : ''}">${c.e_di_gruppo && m.id_mittente !== ME ? `<div class="by"><a href="#/utente/${m.id_mittente}">${esc(nome(m.id_mittente))}</a></div>` : ''}${esc(m.testo)}<div class="by">${fmt(m.data_invio)}</div></div>`).join('') || '<p class="mu">Nessun messaggio: scrivi tu il primo.</p>'}</div>
  <form class="sendrow" data-act="msg" data-c="${c.id_conversazione}"><label class="sr" for="mt">Messaggio</label>
    <input id="mt" type="text" maxlength="500" placeholder="Scrivi un messaggio" autocomplete="off"><button class="btn">Invia</button></form>
  <div class="err" id="err" role="alert"></div>`;
}

function membriHTML(g, soci) {
  const gid = g.id_gruppo, mioRuolo = ruoloIn(ME, gid);
  const attese = DB.iscrizione.filter(i => i.id_gruppo === gid && i.stato === 'in_attesa');
  const ordine = { admin: 0, moderatore: 1, membro: 2 };
  const lista = soci.slice().sort((a, b) => ordine[a.ruolo] - ordine[b.ruolo] || nome(a.id_utente).localeCompare(nome(b.id_utente)));
  const richieste = ME && gestore(ME, gid) && attese.length
    ? `<h2>Richieste di ingresso</h2><ul class="list">${attese.map(i => `<li class="rl">${av(i.id_utente, 36)}<span class="t"><b>${esc(nome(i.id_utente))}</b><span class="s">@${esc((getU(i.id_utente) || {}).username)}</span></span>
      <button class="btn" data-act="accetta" data-g="${gid}" data-u="${i.id_utente}">Accetta</button><button class="btn ghost" data-act="rifiuta" data-g="${gid}" data-u="${i.id_utente}">Rifiuta</button></li>`).join('')}</ul>` : '';
  return richieste + `<h2>${plural(lista.length, 'membro', 'membri')}</h2><ul class="list">${lista.map(i => {
    const u = getU(i.id_utente) || {};
    const az = mioRuolo === 'admin' && i.id_utente !== ME
      ? `${i.ruolo !== 'admin' ? `<button type="button" class="lnk" data-act="promuovi" data-g="${gid}" data-u="${i.id_utente}">${i.ruolo === 'membro' ? 'Rendi moderatore' : 'Rendi admin'}</button>` : ''}<button type="button" class="lnk del" data-act="rimuovi" data-g="${gid}" data-u="${i.id_utente}">Rimuovi</button>` : '';
    return `<li class="rl"><a href="#/utente/${i.id_utente}">${av(i.id_utente, 40)}</a>
      <span class="t"><a href="#/utente/${i.id_utente}"><b>${esc(nome(i.id_utente))}</b></a><span class="s">@${esc(u.username)} · <span class="${online(u) ? 'live' : ''}">${ultimoAcc(u)}</span></span></span>
      <span class="chip">${esc(i.ruolo)}</span>${az}</li>`;
  }).join('')}</ul>`;
}

function vGruppo(id, tab) {
  const g = DB.gruppo.find(x => x.id_gruppo === id);
  if (!g) return vNotFound();
  const attivo = !!ME && iscritto(ME, id), mioRuolo = ME ? ruoloIn(ME, id) : null;
  const soci = DB.iscrizione.filter(i => i.id_gruppo === id && i.stato === 'attiva');
  const aperto = attivo || !g.privato;
  const adminCount = soci.filter(i => i.ruolo === 'admin').length;
  let btn = '';
  if (!ME) btn = '<a class="btn" href="#/entra">Entra per partecipare</a>';
  else if (!attivo && inAttesa(ME, id)) btn = `<p class="mu">Richiesta inviata: aspetta che un admin o un moderatore la accetti.</p><button class="btn ghost" data-act="annulla-richiesta" data-g="${id}">Annulla richiesta</button>`;
  else if (!attivo) btn = g.privato ? `<button class="btn" data-act="richiedi" data-g="${id}">Chiedi di entrare</button>` : `<button class="btn" data-act="join" data-g="${id}">Iscriviti</button>`;
  else if (mioRuolo === 'admin' && adminCount < 2) btn = '<p class="mu">Sei l’unico admin: per uscire, prima rendi admin un altro membro.</p>';
  else btn = `<button class="btn ghost" data-act="leave" data-g="${id}">Esci dal gruppo</button>`;
  const tabs = [['', 'Bacheca'], ['chat', 'Chat'], ['membri', 'Membri']];
  const nav = `<nav class="subtabs" aria-label="Sezioni del gruppo">${tabs.map(([k, l]) => `<a href="#/gruppo/${id}${k ? '/' + k : ''}" ${(tab || '') === k ? 'aria-current="page"' : ''}>${l}</a>`).join('')}</nav>`;
  let corpo;
  if (!aperto) corpo = '<p class="mu empty">Gruppo privato: bacheca, chat ed elenco dei membri sono visibili solo ai membri.</p>';
  else if (tab === 'chat') {
    const c = DB.conversazione.find(x => x.id_gruppo === id);
    corpo = attivo && c ? chatHTML(c) : '<p class="mu empty">Iscriviti al gruppo per entrare nella chat.</p>';
  } else if (tab === 'membri') corpo = membriHTML(g, soci);
  else {
    const posts = DB.post.filter(p => p.id_gruppo === id).sort(byDesc('data_pubblicazione'));
    corpo = (attivo ? composeHTML(id) : '') + feedOf(posts);
  }
  return `<p><a class="lk" href="#/gruppi">Tutti i gruppi</a></p><h1>${esc(g.nome)}</h1>
  <p>${esc(g.descrizione || '')}</p>
  <p class="mu">${g.privato ? 'Gruppo privato' : 'Gruppo pubblico'} · ${plural(soci.length, 'membro', 'membri')} · creato il ${fmtD(g.data_creazione)} da <a class="lk" href="#/utente/${g.id_creatore}">${esc(nome(g.id_creatore))}</a></p>
  <div class="acts">${btn}</div>${nav}${corpo}`;
}

/* ---- Messaggi ---- */
const convTitle = c => {
  if (c.id_gruppo) { const g = DB.gruppo.find(x => x.id_gruppo === c.id_gruppo); return g ? g.nome : 'Gruppo'; }
  if (c.titolo) return c.titolo;
  const altro = DB.partecipa.find(p => p.id_conversazione === c.id_conversazione && p.id_utente !== ME);
  return altro ? nome(altro.id_utente) : 'Conversazione';
};

function vMessaggi() {
  const mie = DB.partecipa.filter(p => p.id_utente === ME).map(p => DB.conversazione.find(c => c.id_conversazione === p.id_conversazione)).filter(Boolean)
    .map(c => ({ c, m: DB.messaggio.filter(x => x.id_conversazione === c.id_conversazione).sort(byDesc('data_invio'))[0] }))
    .sort((a, b) => String(b.m ? b.m.data_invio : b.c.data_creazione).localeCompare(String(a.m ? a.m.data_invio : a.c.data_creazione)));
  return `<h1>Messaggi</h1>` + (mie.length ? `<ul class="list">${mie.map(({ c, m }) => `<li><a class="rl" href="#/messaggi/${c.id_conversazione}"><span class="t"><b>${esc(convTitle(c))}</b><span class="s">${m ? esc(nome(m.id_mittente) + ': ' + m.testo) : 'Nessun messaggio'}</span></span>${c.e_di_gruppo ? '<span class="chip">Gruppo</span>' : ''}</a></li>`).join('')}</ul>`
    : '<p class="mu empty">Non hai ancora conversazioni. Apri il profilo di qualcuno e scrivigli.</p>');
}

function vChat(id) {
  const c = DB.conversazione.find(x => x.id_conversazione === id);
  if (!c || !DB.partecipa.some(p => p.id_conversazione === id && p.id_utente === ME)) return vNotFound();
  return `<p><a class="lk" href="#/messaggi">Tutte le conversazioni</a>${c.id_gruppo ? ` · <a class="lk" href="#/gruppo/${c.id_gruppo}">Vai al gruppo</a>` : ''}</p><h1>${esc(convTitle(c))}</h1>${chatHTML(c)}`;
}

function vNotifiche() {
  const n = DB.notifica.filter(x => x.id_destinatario === ME).sort(byDesc('data_creazione'));
  const nl = n.filter(x => !x.letta).length;
  return `<h1>Notifiche</h1>` + (n.length ? `${nl ? '<p><button class="btn ghost" data-act="lette">Segna tutte come lette</button></p>' : ''}
  <ul class="list">${n.map(x => `<li class="rl">${x.letta ? '<span class="dot off"></span>' : '<span class="dot" title="Non letta"></span>'}<span class="t">${esc(x.testo)}<span class="s">${fmt(x.data_creazione)}</span></span></li>`).join('')}</ul>`
    : '<p class="mu empty">Nessuna notifica.</p>');
}

function vDati() {
  return `<h1>Dati</h1>
  <p class="mu">Le tabelle del database online che alimenta l’app, nella stessa forma dello schema logico. Vedi solo le righe che il tuo utente può leggere (regole RLS). Le password non sono qui: le gestisce il servizio di autenticazione.</p>
  <ul class="list">${Object.keys(META).map(k => `<li><a class="rl" href="#/dati/${k}"><span class="t"><b>${k}</b><span class="s">${esc(META[k].tipo)}</span></span><span class="chip">${plural(DB[k].length, 'riga', 'righe')}</span></a></li>`).join('')}</ul>
  <p><button type="button" class="btn ghost" data-act="aggiorna">Aggiorna i dati</button></p>`;
}

function vTabella(k) {
  if (!META[k]) return vNotFound();
  const cols = COLS[k] || [];
  const cell = v => v === null || v === undefined ? '—' : typeof v === 'boolean' ? (v ? 'sì' : 'no') : esc(v);
  return `<p><a class="lk" href="#/dati">Tutte le tabelle</a></p><h1>${k}</h1><p class="mu">${esc(META[k].tipo)} · chiave primaria: ${META[k].pk.join(' + ')}</p>
  <div class="tw"><table><thead><tr>${cols.map(c => `<th class="${META[k].pk.includes(c) ? 'pk' : ''}">${c}</th>`).join('')}</tr></thead>
  <tbody>${DB[k].length ? DB[k].map(r => `<tr>${cols.map(c => `<td title="${esc(r[c])}">${cell(r[c])}</td>`).join('')}</tr>`).join('') : `<tr><td colspan="${cols.length}" class="vuota">La tabella è vuota.</td></tr>`}</tbody></table></div>`;
}

/* ---------- Router ---------- */
const UUID = '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})';
const routes = [
  [/^\/entra$/, () => vAuth(false), ''],
  [/^\/registrati$/, () => vAuth(true), ''],
  [/^\/?$/, () => vFeed(), 'home'],
  [/^\/post\/(\d+)$/, id => vPost(+id), 'home'],
  [/^\/cerca$/, qs => vCerca(qs), 'cerca'],
  [/^\/tag\/(\d+)$/, id => vTag(+id), 'cerca'],
  [new RegExp('^/utente/' + UUID + '$'), id => vUtente(id), ''],
  [/^\/modifica$/, () => vModifica(), ''],
  [/^\/gruppi$/, () => vGruppi(), 'gruppi'],
  [/^\/gruppi\/nuovo$/, () => vNuovoGruppo(), 'gruppi'],
  [/^\/gruppo\/(\d+)(?:\/(chat|membri))?$/, (id, tab) => vGruppo(+id, tab), 'gruppi'],
  [/^\/messaggi$/, () => vMessaggi(), 'messaggi'],
  [/^\/messaggi\/(\d+)$/, id => vChat(+id), 'messaggi'],
  [/^\/notifiche$/, () => vNotifiche(), ''],
  [/^\/dati$/, () => vDati(), 'dati'],
  [/^\/dati\/([a-z_]+)$/, k => vTabella(k), 'dati']
];
const RISERVATE = [/^\/messaggi/, /^\/notifiche$/, /^\/modifica$/, /^\/gruppi\/nuovo$/];

function render(keepScroll) {
  if (!sb) return;
  const h = location.hash.slice(1) || '/';
  const [path, query] = h.split('?');
  const isAuth = path === '/entra' || path === '/registrati';
  if (!ME && RISERVATE.some(re => re.test(path))) { location.replace('#/entra'); return; }
  if (ME && isAuth) { location.replace('#/'); return; }
  if (path !== lastPath) { replyTo = null; lastPath = path; }
  const params = new URLSearchParams(query || '');
  let html = null, section = '';
  for (const [re, fn, sec] of routes) {
    const m = path.match(re);
    if (m) { html = fn(...m.slice(1), params); section = sec; break; }
  }
  view.innerHTML = html || vNotFound();
  document.querySelectorAll('.tabs a').forEach(a => {
    const on = a.dataset.s === section;
    a.classList.toggle('on', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  const h1 = view.querySelector('h1');
  document.title = (h1 ? h1.textContent + ' – ' : '') + 'Piazza';
  const me = document.getElementById('me');
  me.href = ME ? '#/utente/' + ME : '#/entra';
  me.innerHTML = ME ? av(ME, 32) : '';
  me.hidden = !ME;
  document.getElementById('logout').hidden = !ME;
  document.getElementById('bell').hidden = !ME;
  document.getElementById('entra-link').hidden = !!ME;
  document.getElementById('tab-messaggi').hidden = !ME;
  updateBadge();
  if (path === '/cerca') runSearch();
  if (view.querySelector('.chat')) window.scrollTo(0, document.body.scrollHeight);
  else if (!keepScroll) window.scrollTo(0, 0);
}

function updateBadge() {
  const unread = ME ? DB.notifica.filter(n => n.id_destinatario === ME && !n.letta).length : 0;
  const badge = document.getElementById('badge');
  badge.hidden = !unread; badge.textContent = unread;
}

/* ---------- Azioni (scritture sul database online) ---------- */
// Chi segue o chi è nel gruppo cambia quali post si possono vedere: vanno riletti anche quelli.
const TAB_POST = ['post', 'allegato', 'commento', 'reazione', 'post_hashtag', 'hashtag'];
async function esegui(fn, tabelle) {
  try { await fn(); await loadAll(tabelle); render(true); }
  catch (e) { avviso(erroreMsg(e)); }
}

async function nuovoPost(form) {
  const testo = document.getElementById('txt').value.trim();
  const files = [...document.getElementById('files').files].slice(0, 4);
  if (!testo && !files.length) return setErr('Scrivi qualcosa o aggiungi una foto o un video.');
  const grande = files.find(f => f.size > 30 * 1024 * 1024);
  if (grande) return setErr(`“${grande.name}” supera i 30 MB: scegli un file più leggero.`);
  const btn = form.querySelector('.btn:last-child'); if (btn) btn.disabled = true;
  const sel = form.dataset.g ? 'g:' + form.dataset.g : document.getElementById('vis').value;
  try {
    const caricati = [];
    for (const f of files) caricati.push([await caricaFile(f, ''), f]);
    let gid = null, vis = sel;
    if (sel.startsWith('g:')) { gid = +sel.slice(2); const g = DB.gruppo.find(x => x.id_gruppo === gid); vis = g && g.privato ? 'gruppo' : 'pubblico'; }
    const post = await q(sb.from('post').insert({ id_autore: ME, id_gruppo: gid, testo: testo || null, visibilita: vis }).select().single());
    if (caricati.length) {
      await q(sb.from('allegato').insert(caricati.map(([path, f], i) => ({
        id_post: post.id_post, n_allegato: i + 1, tipo: f.type.startsWith('video') ? 'video' : 'foto', url: pubUrl(path), alt_text: f.name
      }))));
    }
    const tags = [...new Set([...testo.matchAll(/#([\p{L}\p{N}_]+)/gu)].map(m => m[1].toLowerCase()))];
    if (tags.length) {
      await q(sb.from('hashtag').upsert(tags.map(tag => ({ tag })), { onConflict: 'tag', ignoreDuplicates: true }));
      const hs = await q(sb.from('hashtag').select('id_hashtag,tag').in('tag', tags));
      await q(sb.from('post_hashtag').insert(hs.map(h => ({ id_post: post.id_post, id_hashtag: h.id_hashtag }))));
    }
    await loadAll(['post', 'allegato', 'hashtag', 'post_hashtag']);
    render(true);
  } catch (e) { if (btn) btn.disabled = false; setErr(erroreMsg(e)); }
}

async function eliminaPost(id) {
  if (!confirm('Eliminare il post? Spariranno anche allegati, commenti e reazioni.')) return;
  const percorsi = DB.allegato.filter(a => a.id_post === id).map(a => pathDaUrl(a.url)).filter(Boolean);
  try {
    await q(sb.from('post').delete().eq('id_post', id));
    if (percorsi.length) { try { await sb.storage.from('media').remove(percorsi); } catch (e) { /* i file restano, ma il post è andato */ } }
    await loadAll(['post', 'allegato', 'commento', 'reazione', 'post_hashtag']);
    location.hash = '#/';
    render();
  } catch (e) { avviso(erroreMsg(e)); }
}

async function commenta(form) {
  const testo = document.getElementById('ct').value.trim();
  if (!testo) return setErr('Scrivi il commento prima di inviarlo.');
  const padre = document.getElementById('padre').value, pid = +form.dataset.p;
  replyTo = null;
  await esegui(async () => {
    await q(sb.from('commento').insert({ id_post: pid, id_autore: ME, id_commento_padre: padre ? +padre : null, testo }));
    const post = DB.post.find(x => x.id_post === pid), lista = [[post.id_autore, 'commento', `${nome(ME)} ha commentato il tuo post.`]];
    const c = padre && DB.commento.find(x => x.id_commento === +padre);
    if (c && c.id_autore !== post.id_autore) lista.push([c.id_autore, 'commento', `${nome(ME)} ha risposto al tuo commento.`]);
    await notificaA(lista);
  }, ['commento']);
}

async function inviaMessaggio(form) {
  const testo = document.getElementById('mt').value.trim();
  if (!testo) return setErr('Scrivi un messaggio prima di inviarlo.');
  const cid = +form.dataset.c;
  await esegui(async () => {
    await q(sb.from('messaggio').insert({ id_conversazione: cid, id_mittente: ME, testo }));
    const c = DB.conversazione.find(x => x.id_conversazione === cid);
    if (c && !c.e_di_gruppo) await notificaA(DB.partecipa.filter(p => p.id_conversazione === cid).map(p => [p.id_utente, 'messaggio', `${nome(ME)} ti ha scritto un messaggio.`]));
  }, ['messaggio']);
}

async function reagisci(p, t) {
  await esegui(async () => {
    const mia = DB.reazione.find(r => r.id_post === p && r.id_utente === ME);
    let nuova = true;
    if (mia && mia.id_tipo === t) { await q(sb.from('reazione').delete().eq('id_utente', ME).eq('id_post', p)); nuova = false; }
    else if (mia) await q(sb.from('reazione').update({ id_tipo: t, data_reazione: nowISO() }).eq('id_utente', ME).eq('id_post', p));
    else await q(sb.from('reazione').insert({ id_utente: ME, id_post: p, id_tipo: t }));
    if (nuova) await notificaA([[DB.post.find(x => x.id_post === p).id_autore, 'reazione', `${nome(ME)} ha reagito al tuo post.`]]);
  }, ['reazione']);
}

async function creaGruppo() {
  const nomeG = document.getElementById('gn').value.trim();
  if (!nomeG) return setErr('Dai un nome al gruppo.');
  const descr = document.getElementById('gd').value.trim(), priv = document.getElementById('gp').checked;
  try {
    const g = await q(sb.from('gruppo').insert({ nome: nomeG, descrizione: descr || null, privato: priv, id_creatore: ME }).select().single());
    await q(sb.from('iscrizione').insert({ id_utente: ME, id_gruppo: g.id_gruppo, ruolo: 'admin', stato: 'attiva' }));
    await loadAll(['gruppo', 'iscrizione', 'conversazione', 'partecipa']);
    location.hash = '#/gruppo/' + g.id_gruppo;
    render();
  } catch (e) { setErr(erroreMsg(e)); }
}

async function salvaProfilo() {
  const f1 = document.getElementById('f1').value.trim(), f2 = document.getElementById('f2').value.trim(), f3 = document.getElementById('f3').value.trim();
  const bio = document.getElementById('bio').value.trim(), colore = document.getElementById('col').value;
  const foto = document.getElementById('avf').files[0];
  if (!f1) return setErr('Il nome non può essere vuoto.');
  if (foto && foto.size > 10 * 1024 * 1024) return setErr('La foto supera i 10 MB: scegline una più leggera.');
  try {
    const u = getU(ME), cambio = { bio: bio || null, colore };
    let vecchio = null;
    if (foto) { cambio.avatar_url = pubUrl(await caricaFile(foto, 'avatar-')); vecchio = pathDaUrl(u.avatar_url); }
    await q(sb.from('utente').update(cambio).eq('id_utente', ME));
    if (persona(ME)) await q(sb.from('persona').update({ nome: f1, cognome: f2 || null, data_nascita: f3 || null }).eq('id_utente', ME));
    else await q(sb.from('pagina').update({ nome_pagina: f1, categoria: f2 || 'Altro', sito_web: f3 || null }).eq('id_utente', ME));
    if (vecchio) { try { await sb.storage.from('media').remove([vecchio]); } catch (e) { /* ignora */ } }
    await loadAll(['utente', 'persona', 'pagina']);
    location.hash = '#/utente/' + ME;
    render();
  } catch (e) { setErr(erroreMsg(e)); }
}

async function apriChat(u) {
  try {
    const cid = await q(sb.rpc('apri_chat', { altro: u }));
    await loadAll(['conversazione', 'partecipa']);
    location.hash = '#/messaggi/' + cid;
    render();
  } catch (e) { avviso(erroreMsg(e)); }
}

async function gruppoAzione(act, g, u) {
  const gr = DB.gruppo.find(x => x.id_gruppo === g);
  await esegui(async () => {
    const mio = { id_utente: u || ME, id_gruppo: g };
    if (act === 'join') await q(sb.from('iscrizione').insert({ id_utente: ME, id_gruppo: g, ruolo: 'membro', stato: 'attiva' }));
    else if (act === 'richiedi') await q(sb.from('iscrizione').insert({ id_utente: ME, id_gruppo: g, ruolo: 'membro', stato: 'in_attesa' }));
    else if (act === 'annulla-richiesta' || act === 'leave') await q(sb.from('iscrizione').delete().eq('id_utente', ME).eq('id_gruppo', g));
    else if (act === 'accetta') {
      await q(sb.from('iscrizione').update({ stato: 'attiva', data_iscrizione: oggi() }).eq('id_utente', mio.id_utente).eq('id_gruppo', g));
      await notificaA([[u, 'gruppo', `Sei stato accettato nel gruppo ${gr.nome}.`]]);
    } else if (act === 'rifiuta') {
      await q(sb.from('iscrizione').delete().eq('id_utente', u).eq('id_gruppo', g));
      await notificaA([[u, 'gruppo', `La tua richiesta per il gruppo ${gr.nome} non è stata accettata.`]]);
    } else if (act === 'promuovi') {
      const i = iscr(u, g), nuovo = i.ruolo === 'membro' ? 'moderatore' : 'admin';
      await q(sb.from('iscrizione').update({ ruolo: nuovo }).eq('id_utente', u).eq('id_gruppo', g));
      await notificaA([[u, 'gruppo', `Ora sei ${nuovo} del gruppo ${gr.nome}.`]]);
    } else if (act === 'rimuovi') {
      await q(sb.from('iscrizione').delete().eq('id_utente', u).eq('id_gruppo', g));
      await notificaA([[u, 'gruppo', `Sei stato rimosso dal gruppo ${gr.nome}.`]]);
    }
  }, ['iscrizione', 'conversazione', 'partecipa', 'notifica', ...TAB_POST]);
}

/* ---------- Eventi ---------- */
const LIBERE = new Set(['tab', 'rispondi', 'annulla', 'aggiorna', 'riprova']);

view.addEventListener('submit', e => {
  const f = e.target.closest('form[data-act]');
  if (!f) return;
  e.preventDefault();
  const a = f.dataset.act;
  if (a === 'login') return login();
  if (a === 'register') return registra();
  if (!ME) { location.hash = '#/entra'; return; }
  if (a === 'post') nuovoPost(f);
  else if (a === 'commenta') commenta(f);
  else if (a === 'msg') inviaMessaggio(f);
  else if (a === 'crea-gruppo') creaGruppo();
  else if (a === 'salva-profilo') salvaProfilo();
});

view.addEventListener('change', e => {
  if (e.target.id !== 'files') return;
  const n = e.target.files.length;
  document.getElementById('sel').textContent = !n ? '' : n > 4 ? 'Verranno usati solo i primi 4 file.' : plural(n, 'file selezionato', 'file selezionati');
});

view.addEventListener('click', e => {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  const act = b.dataset.act;
  if (!ME && !LIBERE.has(act)) { location.hash = '#/entra'; return; }
  if (act === 'react') reagisci(+b.dataset.p, +b.dataset.t);
  else if (act === 'elimina') eliminaPost(+b.dataset.p);
  else if (act === 'rispondi') {
    const c = DB.commento.find(x => x.id_commento === +b.dataset.c);
    replyTo = c.id_commento;
    document.getElementById('padre').value = c.id_commento;
    const rt = document.getElementById('rt');
    rt.hidden = false;
    rt.innerHTML = `Risposta a ${esc(nome(c.id_autore))} · <button type="button" class="lnk" data-act="annulla">Annulla</button>`;
    document.getElementById('ct').focus();
  } else if (act === 'annulla') {
    replyTo = null;
    document.getElementById('padre').value = '';
    document.getElementById('rt').hidden = true;
  } else if (act === 'segui') {
    const u = b.dataset.u;
    esegui(async () => {
      if (segue(ME, u)) await q(sb.from('segue').delete().eq('id_follower', ME).eq('id_seguito', u));
      else { await q(sb.from('segue').insert({ id_follower: ME, id_seguito: u })); await notificaA([[u, 'follower', `${nome(ME)} ha iniziato a seguirti.`]]); }
    }, ['segue', 'notifica', ...TAB_POST]);
  } else if (act === 'dm') apriChat(b.dataset.u);
  else if (['join', 'richiedi', 'annulla-richiesta', 'leave', 'accetta', 'rifiuta', 'promuovi', 'rimuovi'].includes(act)) gruppoAzione(act, +b.dataset.g, b.dataset.u);
  else if (act === 'esci') esci();
  else if (act === 'lette') esegui(async () => { await q(sb.from('notifica').update({ letta: true }).eq('id_destinatario', ME).eq('letta', false)); }, ['notifica']);
  else if (act === 'aggiorna') esegui(async () => { }, undefined);
  else if (act === 'riprova') avvia();
  else if (act === 'tab') {
    document.querySelectorAll('.seg button').forEach(x => x.setAttribute('aria-pressed', x === b));
    runSearch();
  }
});

view.addEventListener('input', e => { if (e.target.id === 'q') runSearch(); });

/* ---------- Avvio ---------- */
async function avvia() {
  if (!CONFIG_OK) { view.innerHTML = vSetup(); return; }
  if (!window.supabase) {
    view.innerHTML = '<h1>Libreria non caricata</h1><p class="mu">Non riesco a caricare la libreria di Supabase. Controlla la connessione e ricarica la pagina.</p>';
    return;
  }
  if (!sb) sb = window.supabase.createClient(SUPABASE_URL.trim(), SUPABASE_KEY.trim());
  view.innerHTML = '<p class="mu empty">Caricamento…</p>';
  try {
    const { data } = await sb.auth.getSession();
    ME = data && data.session ? data.session.user.id : null;
    await loadAll();
  } catch (e) { view.innerHTML = vErroreConnessione(e); return; }
  if (!avvia.ascolto) {
    avvia.ascolto = true;
    sb.auth.onAuthStateChange((ev, session) => {
      const id = session && session.user ? session.user.id : null;
      if (id !== ME) { ME = id; setTimeout(async () => { try { await loadAll(); } catch (e) { /* ignora */ } avviaRealtime(); render(); }, 0); }
    });
  }
  avviaRealtime();
  render();
}

document.getElementById('logout').addEventListener('click', () => { if (sb) esci(); });
window.addEventListener('hashchange', () => render());
avvia();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => { /* funziona solo su https o localhost */ }));
}
