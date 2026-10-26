# CTU PCT v0.20 — Licenza e accettazione iniziale

La schermata iniziale mostra il testo integrale italiano sotto
**CC BY-NC-SA 4.0**, la sezione **CC BY-NC-SA 4.0 - Testo ufficiale inglese**
e le **Avvertenze d’uso**. Richiede una sola spunta:

> Ho letto e accetto la licenza CC BY-NC-SA 4.0 e le avvertenze d’uso,
> compreso l’articolo 5 sull’esclusione di garanzie e la limitazione
> di responsabilità.

Il pulsante Continua resta disabilitato fino alla selezione. Il motore
blocca le operazioni dell’app prima dell’accettazione. Chiudere la
schermata con Escape o cliccando sullo sfondo non consente di superarla.
Le ricevute nuove registrano una conferma unica; quelle precedenti
complete restano valide se versione e impronta dei testi coincidono.

Il testo di `AVVERTENZE.txt` rimane integralmente quello fornito dal
titolare, inclusa la parola «accertenze». Compare sia al primo avvio
sia in Informazioni. Il suo SHA-256 è
`0dd09c3362974415866376eddba8a5e0f0aa1a540d5fda52030aee508ead1a8f`.
Fa parte dell’impronta dei termini: una ricevuta riferita a testi diversi
richiede una nuova accettazione.

I testi ufficiali `LICENSE.txt` e `LICENSE.it.txt` sono conservati.
L’[articolo 5 ufficiale](https://creativecommons.org/licenses/by-nc-sa/4.0/legalcode.it#s5)
subordina l’esclusione di garanzie e la limitazione di responsabilità
ai limiti della legge applicabile. Il testo inserito nell’app non
certifica l’efficacia assoluta della clausola.
L’autore Dr. Pietro Cinaglia, Ph.D. e la fonte originale restano
in Informazioni, raggiungibile dall’icona “i” e da About CTU PCT.

## Verifiche della versione

La build Universal del 6 ottobre 2026 supera **77 test automatici**
e i controlli di sintassi, senza warning di compilazione o deprecazione.
Il collaudo dell’interfaccia carica il vero `app.asar` della .app generata
con un profilo isolato: **35 scenari superati**. Comprende l’accettazione
unica, le ricevute, il blocco iniziale delle operazioni, il menu
Informazioni, i profili, l’ordinamento dei tribunali, l’attivazione dei
provider e la coerenza del firmatario anche nella generazione effettiva
di una busta di prova. Nessuna richiesta ai provider reali né deposito.

Il confronto byte per byte conferma i **38 file e risorse applicative**
nel pacchetto. Eseguibile e framework includono arm64 e x86_64;
l’eseguibile compilato è stato avviato su Apple Silicon. Non è stato
provato su un Mac Intel distinto. I testi ufficiali, le avvertenze,
gli schemi inclusi, l’icona e i notice del runtime restano conservati.

`Evidenze-v0.20` raccoglie i risultati e le immagini dell’interfaccia.
`CTU-PCT-Desktop-v0.20.zip` contiene i sorgenti;
`CTU-PCT-macOS-Universal-Light-v0.20.zip` contiene l’app compilata.
`CTU-PCT-v0.20.dmg` consente l’installazione tramite trascinamento
su Applicazioni. Le impronte sono in `SHA256-consegna-v0.20.json`.

Il DMG viene verificato per integrità, volume in sola lettura,
corrispondenza dei file con la .app e metadati Finder della disposizione
delle icone. La [guida al DMG](DMG.md) descrive la rigenerazione.
Il bundle conserva le licenze originali dei componenti e non ha
firma Developer ID né notarizzazione Apple.

Le nuove impostazioni della firma e il controllo del firmatario
sono descritti in [Firma e controlli](FIRMA-E-CONTROLLI.md).
