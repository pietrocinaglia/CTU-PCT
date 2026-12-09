# CTU PCT Desktop 0.20 — macOS Universal

FASE DI SVILUPPO: Prototipo (non si garantisce funzionamento, efficacia ed efficienza, ne altre qualità).
-------------

CTU PCT genera `Atto.enc` per il deposito telematico dei CTU e permette
la visualizzazione e la verifica di firme CAdES `.p7m`.

## Avvio

Aprire `CTU-PCT-v0.20.dmg` e trascinare **CTU PCT** sul collegamento
**Applicazioni**. Espellere il volume e avviare l’app da Applicazioni.
È disponibile anche lo ZIP `CTU-PCT-macOS-Universal-Light-v0.20.zip`.
L’app è Universal, con architetture Apple Silicon e Intel, e incorpora
il proprio runtime. Non richiede Node.js per l’utilizzo. Il bundle non
ha firma Developer ID né notarizzazione Apple.

La prima schermata mostra la licenza **CC BY-NC-SA 4.0**, il testo ufficiale
inglese e le **Avvertenze d’uso**. Una sola spunta accetta entrambi i
documenti e sblocca il pulsante Continua. Una ricevuta completa precedente
resta valida se i testi non sono cambiati; una modifica dei termini
richiede una nuova accettazione.

Autore: **Dr. Pietro Cinaglia, Ph.D.**. Licenza, autore e fonte sono
consultabili in **Informazioni**, dall’icona “i” e dal menu macOS
**About CTU PCT**. I testi ufficiali CC e le licenze delle terze parti
sono inclusi nel progetto e nel pacchetto compilato. L’esclusione di
garanzie e la limitazione di responsabilità seguono l’articolo 5 e i
limiti della legge applicabile.

## Crea nuova busta

La barra laterale offre **Crea nuova busta**, **Visualizza firma (.p7m)**
e **Impostazioni**. Il titolo della schermata principale è preceduto da
**Generazione Atto.enc per deposito telematico**.

Il flusso raccoglie i dati del procedimento e del professionista,
permette la scelta dell’atto principale e degli allegati, gestisce
le firme e genera la busta. Sono disponibili nome busta facoltativo,
ruolo, grado, deposito urgente, riferimenti e tipologie CTU.
La PEC dell’ufficio e l’oggetto suggerito sono mostrati per la busta.
Il menu Tribunale è ordinato A–Z.

La firma iniziale è **Firma esterna**. Aruba, InfoCert e Namirial sono
disattivati inizialmente: in Impostazioni la spunta **Attiva** mostra
i campi del provider. Dopo il salvataggio, solo i provider attivi
compaiono nel menu. Disattivare un provider conserva la configurazione.
Le configurazioni precedenti richiedono l’attivazione esplicita.

**Coerenza firmatario** confronta il C.F. del profilo con le firme
verificate dell’atto principale e di DatiAtto.xml. Gli allegati possono
essere firmati da terzi. Una mancata corrispondenza leggibile blocca
la generazione; un C.F. non leggibile richiede verifica manuale e produce
un avviso. Dettagli e fonti in [Firma e controlli](docs/FIRMA-E-CONTROLLI.md).

L’atto principale non può essere riallegato. I controlli verificano
nomi duplicati, firme e XML. Le copie delle firme inserite nella busta
sono preparate senza OCSP/CRL nelle strutture supportate e verificate
nuovamente; gli originali restano conservati.

Ogni generazione crea una cartella distinta. Accanto a `Atto.enc`,
`Atto.msg` e `IndiceBusta.xml` sono presenti **Atto - contenuto**, con
copie dei file effettivamente inclusi nella busta, e **README.txt**, che
spiega l’uso del contenuto come backup personale.

## Impostazioni, schemi e dati locali

Gli XSD ministeriali `XSD_SICI_20260508.zip` sono inclusi e disponibili
senza rete. Gli aggiornamenti degli schemi sono manuali, con
**Schemi ministeriali CTU → Importa da file…**. Una selezione manuale
valida conserva la precedenza ai successivi avvii.

Il catalogo PST dei tribunali usa una cache locale e controlla gli
aggiornamenti all’avvio. Un errore di aggiornamento conserva i dati
validi già disponibili. **Verifica PST** e **Aggiorna catalogo** mostrano
un indicatore indefinito fino alla conclusione e un messaggio di esito.

Una configurazione nuova parte senza profili professionali. I profili
creati dall’utilizzatore sono salvati nel percorso userData del sistema;
eliminare la .app conserva questi dati. Per rimuoverli usare
**Impostazioni → Profili → Elimina**.

La spunta **Debug mode**, disattivata inizialmente, rende visibili
Catalogo PST, Diagnostica PST, Fallback tecnico SOAP/mTLS e gli strumenti
di diagnostica, collaudo e testing.

## Collaudo e fonti

Il collaudo locale crea una busta cifrata con un certificato di prova,
la decifra e confronta i contenuti byte per byte. La busta di prova
serve al collaudo. I controlli locali non attestano l’accettazione di
un deposito da parte del PST.

Le fonti ministeriali e le modalità di collaudo sono documentate in
`docs/VERIFICA-PST-2026-10-04.md` e
`docs/COLLAUDO-BUSTA-2026-10-05.md`. La schermata iniziale e i risultati
verificati della versione sono in `docs/LICENZA-AVVIO.md`.

## Sorgenti e compilazione

Per lavorare sui sorgenti serve **Node.js 22.12.0 o successivo**.
La creazione del pacchetto usa **@electron/packager 20.3.0** ed
**Electron 44.5.1**, con versioni esatte nel lock e 51 dipendenze di
sviluppo senza pacchetti dichiarati deprecati.

- `start-mac.command`: avvia il progetto sorgente.
- `build-mac-app.command`: crea la .app e lo ZIP Universal.
- `build-mac-dmg.command`: compila l’app e crea il DMG con il collegamento ad Applicazioni.
- `npm test`: esegue i test automatici.
- `npm run check`: controlla la sintassi JavaScript.
- `npm run test:xml -- ...`: valida l’XML con gli schemi importati.
- `npm run test:envelope -- /percorso/Atto.msg /cartella/risultati`: collauda il messaggio.

I dettagli della compilazione sono in `docs/BUILD.md`.
La versione dell’app mostrata in Informazioni è **0.20**;
`package.json` usa l’identificatore SemVer **0.20.0**.

Per creare il DMG da una .app già compilata usare
`bash ./build-mac-dmg.command --use-existing-app`. La disposizione delle
icone è inclusa nei metadati Finder, senza dipendenze aggiuntive per
l’esecuzione dello script. Dettagli in `docs/DMG.md`.

# Note
Progetto progettato dall'autore e supportato nella fase implementativa da Codex (ChatGPT).
Il software è gratuito e fornito open-source come da licenza, nasce a scopo di prototipo e non offre alcuna garanzia sulla funzionalità, efficacia ed efficienza.
