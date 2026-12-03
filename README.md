# Piazza – social network con database online (progetto di basi di dati)

Piazza è una PWA (Progressive Web App) collegata a un **database online gratuito** (Supabase, che usa PostgreSQL). Chiunque abbia il link può guardare cosa succede; per pubblicare, commentare, reagire e scrivere si crea un account con solo nome utente e password.

**App online:** _incolla qui il link di GitHub Pages_
**Diagramma E/R:** _aggiungi qui l'immagine, ad esempio `docs/er.png`_

## Cosa fa l'app

- **Ospiti:** senza account si vedono post pubblici, profili, gruppi pubblici (bacheca e membri) e hashtag. Per interagire l'app rimanda all'accesso.
- **Account:** nome utente e password (almeno 6 caratteri). Facoltativi: nome da mostrare e tipo di account (persona o pagina).
- **Profilo personalizzabile:** descrizione, foto profilo, colore dell'avatar e dati diversi per persone (nome, cognome, data di nascita) e pagine (nome, categoria, sito web).
- **Post** con testo, hashtag, **foto e video** (fino a 4 file da 30 MB), visibili a tutti, solo ai follower o solo a un gruppo. Si possono eliminare: spariscono a cascata allegati, commenti, reazioni e hashtag collegati.
- **Reazioni, commenti con risposte, follow, notifiche.**
- **Gruppi fatti di persone vere:** ognuno può crearne uno, pubblico o privato. Nei pubblici si entra con un clic; nei privati si chiede di entrare e un admin o un moderatore accetta o rifiuta (e riceve una notifica). Ogni gruppo ha bacheca, chat tra i membri ed elenco dei membri con ruolo e stato online. L'admin può promuovere o rimuovere i membri.
- **Messaggi diretti** tra due account.
- **Cerca** persone e pagine, hashtag, gruppi e post.
- **Dati:** mostra le tabelle del database come nello schema logico, con le chiavi primarie evidenziate.
- **Tempo reale:** quando qualcuno pubblica o scrive, le altre persone collegate vedono l'aggiornamento senza ricaricare.

## Database online: configurazione (una volta sola, circa 10 minuti)

Il database gratuito si crea con un tuo account: non posso farlo io al posto tuo.

1. Vai su **supabase.com**, accedi (ad esempio con GitHub) e crea un **New project**. Scegli una regione europea e una password per il database (salvala).
2. Apri **SQL Editor → New query**, incolla **tutto** il contenuto di `schema.sql` e premi **Run**. Crea tabelle, trigger, regole di sicurezza, il contenitore per foto e video e gli aggiornamenti in tempo reale. Deve finire con "Success".
3. Vai in **Authentication → Providers → Email** (il nome del menu può cambiare un po') e **disattiva "Confirm email"**, altrimenti ogni account resterebbe in attesa di una conferma via email che Piazza non invia.
4. Vai in **Settings → API Keys** e copia il **Project URL** e la **publishable key** (comincia con `sb_publishable_`; va bene anche la vecchia chiave `anon`). Incollali in `config.js`.
5. Carica il progetto su GitHub Pages (sezione sotto) e apri il link: registra il primo account.

**Sicurezza:** la chiave pubblica è fatta per stare nel browser e chiunque può vederla. I dati sono protetti dalle regole di sicurezza (RLS) in `schema.sql`, che decidono chi può leggere e scrivere ogni riga. Non mettere mai in `config.js` la chiave `secret` o `service_role`.

**Nome utente senza email:** Supabase vuole un'email per ogni account, quindi Piazza usa dietro le quinte `nomeutente@piazza-social.app` (`EMAIL_DOMAIN` in `config.js`). Non viene mai inviata nessuna email. Se alla registrazione compare un errore sull'indirizzo, cambia `EMAIL_DOMAIN` con un altro dominio.

### Limiti del piano gratuito (verificati a fine 2026)

- 500 MB di database, 1 GB per foto e video, 5 GB di traffico al mese, 2 progetti gratuiti.
- **Il progetto va in pausa dopo 7 giorni senza attività.** Se l'app mostra "Non riesco a collegarmi al database", entra nella dashboard e premi Restore/Resume. Fallo prima della demo o della registrazione del video.

## Struttura del repository

```
index.html              pagina unica dell'app
style.css               stili (tema chiaro/scuro, mobile e desktop)
app.js                  logica: account, pagine, ricerca, scritture sul database
config.js               indirizzo e chiave pubblica del tuo progetto Supabase (da compilare)
schema.js               elenco delle tabelle e colonne (usato dalla pagina Dati)
schema.sql              schema del database da eseguire su Supabase
manifest.webmanifest    rende l'app installabile
sw.js                   service worker (fa partire l'app anche senza rete)
icons/                  icone dell'app
docs/                   diagramma E/R e documento PDF (da aggiungere)
```

## Come è collegata all'E/R

Ogni tabella di `schema.sql` ha lo stesso nome e le stesse colonne dello schema logico.

| Tabella | Ruolo nell'E/R |
|---|---|
| `utente`, `persona`, `pagina` | generalizzazione: Utente è il supertipo, Persona e Pagina i sottotipi |
| `allegato` | entità debole, chiave `(id_post, n_allegato)`, eliminata a cascata col post |
| `segue`, `iscrizione`, `partecipa`, `post_hashtag` | tabelle ponte delle relazioni N:M |
| `iscrizione` | ha anche `ruolo` (membro, moderatore, admin) e `stato` (attiva, in_attesa) |
| `reazione` | relazione Utente–Post con attributi, chiave `(id_utente, id_post)` |
| `commento` | relazione ricorsiva tramite `id_commento_padre` |
| `conversazione` | chat singole e chat di gruppo (`id_gruppo` valorizzato, una per gruppo) |

Differenze rispetto a uno schema "da manuale", da dichiarare nel PDF:

- **Le password non stanno nella tabella `utente`:** le gestisce il servizio di autenticazione di Supabase (`auth.users`). `id_utente` è un identificatore `uuid` uguale a quello dell'account.
- **Attributi facoltativi:** `utente.bio`, `avatar_url`, `colore`, `ultimo_accesso`, `persona.cognome`, `persona.data_nascita`, `post.testo` (un post può avere solo foto o video).
- **Lavoro lato database:** trigger che creano utente e persona/pagina alla registrazione, la chat di un gruppo appena creato, i partecipanti della chat di gruppo e le notifiche di richiesta di ingresso; la funzione `apri_chat` per le chat singole.
- **Regole di sicurezza (RLS):** per esempio un post "solo follower" lo leggono solo i follower e uno "gruppo" solo i membri; la chat solo i partecipanti.

## Pubblicare su GitHub Pages

1. Su github.com crea un repository **pubblico** (pulsante "New").
2. Compila `config.js`, poi carica tutti i file e le cartelle (Add file → Upload files, poi Commit changes). Mantieni la cartella `icons/`.
3. Vai in Settings → Pages. In "Build and deployment" scegli "Deploy from a branch", branch `main`, cartella `/ (root)`, poi Save.
4. Dopo circa un minuto il link pubblico appare in cima alla pagina Pages. Copialo in questo README.

Per provare l'app in locale con installazione serve un piccolo server: `python3 -m http.server` nella cartella del progetto e poi `http://localhost:8000`. Aprendo `index.html` con doppio clic l'app si collega comunque al database, ma non si può installare.

## Provare due persone insieme

Apri il link in due schede o due dispositivi e accedi con due account diversi: pubblicazioni, commenti e chat dell'uno compaiono subito all'altro.

## Tecnologie

HTML, CSS e JavaScript senza framework; libreria `supabase-js` caricata da CDN; database PostgreSQL con Row Level Security, trigger, storage per i file e realtime.
