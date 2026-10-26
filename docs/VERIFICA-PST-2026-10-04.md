# CTU PCT v0.17.2 — verifica sulle fonti ministeriali

Acquisizioni e collaudo PST: 4 ottobre 2026. Rapporto completato: 5 ottobre 2026.

**Esito:** il catalogo pubblico e il download dei certificati funzionano nel collaudo effettuato sul Mac. La conformità dell'intero redattore al deposito PCT non è dimostrata. Il profilo XML resta provvisorio e i controlli locali di firma, PDF e allegati coprono soltanto una parte dei requisiti. È stato inoltre riprodotto un difetto preesistente che fa fallire il completamento della generazione quando è presente almeno un allegato.

## Metodo e fonti

Il codice v0.17.1 del handoff è stato confrontato con la v0.17.2 e con fonti ufficiali del PST/Ministero della Giustizia. I documenti del handoff sono contesto del progetto, non fonti normative. Non sono state usate guide di redattori commerciali, blog o documenti degli ordini professionali per stabilire requisiti.

- **S1 — Specifiche tecniche pubblicate il 7 agosto 2024:** [pagina ufficiale PST][s1]. Il testo integrale è stato acquisito dalla [copia ministeriale della Corte d'Appello di Salerno][s1copy], protocollo `m_dg.DOG07.07/08/2024.0004292.ID`, 28 pagine. Sono state lette e ispezionate visivamente le pagine 14–16, articoli 15–17. Il testo base è disponibile tra le evidenze. Il PST elenca anche gli avvisi di rettifica del [16 settembre 2024][rect1] e del [30 ottobre 2024][rect2]: i relativi PDF non sono stati acquisiti, perciò questo controllo non attesta di avere esaminato il testo coordinato completo.
- **S2 — Cifratura AES256:** [comunicazione PST del 23 dicembre 2025][s2], letta integralmente. Stabilisce l'aggiornamento dal 13 gennaio 2026 alle ore 18 e il passaggio a FATAL per algoritmi diversi dal 17 febbraio 2026.
- **S3 — Certificati degli uffici:** [scheda PST sui certificati][s3] e [catalogo pubblico ufficiale][s3live], interrogato realmente tramite Electron con TLS attivo. Form e righe restituite sono evidenza del comportamento osservato, non una specifica API stabile.
- **S4 — DTD:** [pagina ufficiale PST][s4] e archivio `DTD_20180328.zip`, acquisito dall'host HTTPS `servizipst.giustizia.it`. È stato usato il DTD alla radice per `IndiceBusta`, non quello della Cassazione.
- **S5 — Servizi web:** [pubblicazione PST della versione 1.69, 12 febbraio 2026][s5]. La pagina e le informazioni indicizzate della documentazione ufficiale sono state consultate; il PDF integrale e l'archivio allegato `A1_WSDL_CATALOG_v1.52b.zip` non sono stati acquisiti. Nessuna attestazione di conformità al WSDL deriva da questa consultazione parziale.
- **S6 — XSD SICI:** [pubblicazione del 22 luglio 2026][s6] e [comunicazione ufficiale di rilascio][s6news]. La comunicazione indica disponibilità sul Model Office e rinvia a un successivo avviso per l'esercizio in produzione. Non è stata accertata qui la successiva messa in produzione. L'archivio `XSD_SICI_20260720.zip` non è stato acquisito; nessun test XSD è stato eseguito contro questa release.

I download diretti da `pst.giustizia.it` sono falliti per un certificato TLS scaduto; lo strumento di consultazione web ha restituito timeout/502 su alcuni allegati. L'host `servizipst.giustizia.it` era utilizzabile per il catalogo e il DTD, ma restituiva 404 per gli archivi recenti. Il download alternativo del WSDL via HTTP è stato respinto dal controllo automatico di approvazione per il rischio di manomissione. Non sono stati usati HTTP, opzioni che disabilitano TLS o copie non ufficiali per completare i controlli mancanti.

## Funzioni implementate e risultato della verifica

I riferimenti al codice sono relativi alla cartella del progetto. **Confermato** indica soltanto il requisito o il comportamento specificato nella riga; **parziale** indica una copertura incompleta; **non verificato** indica assenza della prova necessaria.

| Funzione | Evidenza nel codice | Risultato e limite | Fonte |
|---|---|---|---|
| Catalogo pubblico | `src/providers/pst-catalog.js`, `fetchPublicOffices`, `parsePublicOffices` | **Confermato nel collaudo reale:** ricerca generale riuscita; TORINO restituisce 28 voci Tribunale. Nome, codice, città e certificato provengono dalla stessa riga. | S3, risposte XHTML salvate |
| Selezione dell'ufficio | `listOffices` | **Parziale:** 441 voci denominate Tribunale, 141 denominate Tribunale Ordinario, incluso Model Office. Sono presenti voci storiche e altri tipi di tribunale. I numeri non rappresentano il totale degli uffici ordinari attivi né l'abilitazione a un deposito CTU. | S3, catalogo acquisito |
| Certificato di cifratura | `resolveOffice`, `downloadPublicCertificate`, `validateAndDescribeCertificate` | **Confermato per quattro uffici:** download DER leggibile per Torino, Trento, Trieste e Venezia. Il codice legge date, issuer e seriale; non valida catena/revoca o scadenza come condizione bloccante. | S3; S1 art. 17, c. 3 |
| SOAP/mTLS alternativo | `soapCall`, `fetchSoapOffices` | **Non verificato in esercizio:** endpoint non configurato. Sono implementati `getDistretti`, `getListaUfficiGiudiziari`, `getListaUfficiGiudiziariDistretto`, `getCertificato`. La ricerca per distretto è riscontrabile nelle informazioni indicizzate di S5; il WSDL completo e l'interoperabilità reale restano da controllare. I test SOAP usano un server simulato. | S5 |
| Cache uffici/certificati | `readFreshCache`, `cachedCertificate` | **Scelta applicativa:** la cache offline è segnalata. Non dimostra attualità, validità o abilitazione dell'ufficio; il certificato memorizzato è soltanto riletto come X.509. | Codice; S3 come fonte dei dati |
| Diagnostica e sua esportazione | `diagnose`, `pst-trace.js`, `src/main.js` | **Confermato:** TXT e quattro allegati sanitizzati esportati tramite preload e IPC reali. URL, stato del form, opzioni, status, trasporto e byte sono registrati; i cookie sono rappresentati dai soli nomi. È uno strumento locale di collaudo. | Risposte S3; prova Electron |
| `DatiAtto.xml` CTU | `generateDatiAttoXml`; `config/pct-profile.json` | **Non verificato contro XSD:** esempio XML ben formato, profilo `sicid-ctu-v0.2-provisional`. Root, namespace, evento `depositoPerizia`, procedimento e ruoli non sono stati validati sugli schemi effettivamente in esercizio. Il test esistente cerca stringhe, non valida lo schema. Non è dimostrato che i namespace siano errati: manca la prova di compatibilità. | S1 art. 15, c. 1, lett. f; S6 |
| Firma dell'atto e dei dati | `writeEnvelope`, `inspectCades` | **Parziale:** entrambi i file devono essere leggibili come CAdES; non è accertata la qualifica del firmatario. Il motore della busta non valida l'XML estratto né lo confronta con i dati del procedimento; i controlli UI di associazione del file non sostituiscono la validazione XSD. | S1 art. 15 |
| Lettore CAdES, firmatari ed estrazione | `extractCadesContent`, `inspectCadesDetailed` | **Parziale:** verifica dell'integrità tramite OpenSSL `-verify -noverify`, estrazione, hash e metadati; test con due firmatari. Non verifica la catena di fiducia, revoca, qualifica o conformità completa CAdES-BES. `signingTime` viene letto dal CMS, non certificato come marca temporale. | S1 art. 15, c. 2; codice |
| Firma esterna e firma remota | UI; `src/providers/signing.js` e adapter | **Parziale:** l'associazione esterna confronta il contenuto con l'originale; i provider hanno test simulati. Il PST descrive requisiti del risultato firmato, non certifica le API Aruba/InfoCert/Namirial o la procedura OTP. PAdES non è implementato nel motore della busta: è una limitazione del supporto, non un obbligo di offrire entrambi i formati. | S1 art. 15; codice |
| PDF principale | `inspectCades`, controllo `%PDF-` | **Parziale:** riconosce l'intestazione. Non controlla struttura completa, testo selezionabile, protezioni o contenuti attivi. | S1 art. 15, c. 1 |
| Estensioni degli allegati | `ALLOWED_BASE_EXTENSIONS` | **Confermato rispetto al testo acquisito:** confronto automatico esatto delle 29 estensioni con l'art. 16. Nessuna estensione mancante o aggiunta. | S1 art. 16, p. 15 |
| Contenuto degli allegati e firma selettiva | `validateAttachmentName`, `writeEnvelope` | **Parziale:** l'estensione non verifica contenuti attivi, tipo effettivo o file interni a email/archivi. La scelta della firma è demandata all'utente; le condizioni di obbligatorietà non sono automatizzate. | S1 art. 16 |
| `IndiceBusta.xml` | `generateIndiceBustaXml` | **Confermato sul campione:** `xmllint --nonet --noout --valid` passa contro il DTD S4 con atto, dati e due allegati. È validazione strutturale di quel campione; non copre semantica del deposito, DatiAtto o qualifica delle firme. | S4 |
| `Atto.msg` MIME | `buildMimeAttoMsg`, `writeEnvelope` | **Parziale:** presenti indice, dati firmati, atto e allegati con codifica base64. Il test locale controlla composizione; manca un collaudo ministeriale che provi accettazione della busta prodotta. | S1 art. 17, c. 2 |
| Completamento della busta con allegati | `writeEnvelope`, `src/core/pct.js:355` | **Difetto riprodotto in Electron:** `attachments.map(path.basename)` passa l'indice numerico del callback come secondo argomento a `path.basename`, producendo `ERR_INVALID_ARG_TYPE`. `Atto.enc` è già stato scritto, ma il report finale e il risultato dell'operazione non vengono completati. Il caso senza allegati riesce. | Prova locale `envelope-cases.json`; codice |
| `Atto.enc` AES256 | `encryptAttoMsgAes256`, `inspectEnvelope` | **Riscontro dell'algoritmo confermato:** cifratura CMS/DER con `-aes256`, coerente con l'aggiornamento S2. La leggibilità DER e l'algoritmo non provano da soli la corretta accettazione del deposito. | S2; S1 art. 17, c. 3 |
| Limite della busta | `maxEnvelopeBytes`, `inspectEnvelope` | **Parziale:** il requisito pubblicato è 60 Megabyte. Il codice controlla soltanto `Atto.enc` con 62.914.560 byte, cioè 60 MiB. La corrispondenza del limite in byte e il messaggio PEC completo non sono stati verificati; il file è generato anche quando il controllo locale non passa, con segnalazione nella UI. | S1 art. 17, c. 4–6; codice |
| Preflight, SHA-256 e report | UI; `inspectEnvelope`, `validation-report.json` | **Controlli locali:** il report include `prototype: true`; non rappresenta un esito di controlli ministeriali o una ricevuta di deposito. | Codice; S1 art. 17 per gli esiti del gestore |
| PEC, ReGIndE e ricevute | Nessun invio nel flusso corrente | **Non implementati:** il progetto genera file; non invia PEC, verifica iscrizione del mittente o gestisce ricevute/esiti di cancelleria. | S1 art. 17 |
| Profili CTU, quattro step, icona, licenze e bundle macOS | `src/profiles/`, UI, script di build | **Scelte applicative:** non sono adempimenti ministeriali verificabili mediante PST. Il collaudo qui riguarda macOS arm64; non è stata prodotta o testata una nuova Universal App su Intel. | Codice e collaudo locale |

## Prove riproducibili

La baseline v0.17.1 è stata prima eseguita sul PST reale tramite Electron: HTTPS riusciva e il catalogo falliva, riproducendo il handoff. La versione corretta ha riconosciuto 441 voci, senza usare un catalogo precompilato come sostituto del PST. I quattro certificati sono stati scaricati realmente; fingerprint e date sono in `certificati-4-uffici.json` tra le evidenze.

La suite v0.17.2 contiene 39 test, tutti superati, oltre a `npm run check`. I nuovi test usano catture reali sanitizzate e controllano associazione riga/certificato, valore `giudiziari`, parametri di routing, prima azione di aggiornamento, sessione ed esportazione senza valori segreti. La stessa regressione eseguita contro il codice non corretto falliva in tre casi su quattro. I test di firma e busta ereditati restano test locali, senza attribuzione di conformità ministeriale.

La cartella delle evidenze include `verifica-formati/validation.json`, il campione `IndiceBusta.xml` validato, il suo DTD e l'esempio `DatiAtto.xml`. Quest'ultimo è conservato come evidenza della generazione attuale, **non come modello XML approvato dal Ministero**.

Una prova aggiuntiva di audit, eseguita con Electron 44.5.1 / Node 24.21.0 su macOS arm64, ha confrontato lo stesso flusso demo con zero allegati e con un allegato TXT. Il primo riesce; il secondo riproduce l'errore indicato nella tabella. La suite esistente usa `attachments: []` nel suo test end-to-end e non rileva questo difetto. Nello stesso ambiente il controllo dell'algoritmo rifiuta campioni cifrati con AES128 e AES192 e accetta il campione AES256. Log ed esiti sono tra le evidenze; le chiavi e i file di firma demo usati in questa prova sono stati eliminati. Queste prove usano dati artificiali e non effettuano depositi.

## Lavoro ancora necessario prima di attestare la conformità del deposito

1. Acquisire gli avvisi di rettifica e gli archivi ufficiali XSD/WSDL via HTTPS verificato; determinare la release XSD effettivamente in esercizio mediante l'avviso di produzione.
2. Validare gli XML generati, inclusi ruoli, namespace e evento CTU, senza dedurre il risultato dai test che cercano stringhe.
3. Correggere il difetto di generazione con allegati e coprire il caso nel test end-to-end; completare i controlli di firma qualificata, PDF e contenuti degli allegati, e definire con precisione il limite applicato alla busta e al messaggio.
4. Collaudare la busta sul Model Office e le integrazioni di firma con i rispettivi fornitori. Un eventuale deposito reale o l'invio di messaggi richiede una richiesta specifica; nessuno è stato effettuato in questo lavoro.

Il fix presente modifica il catalogo e la diagnostica; non implementa queste estensioni, non introduce DepositRegistry e non cambia il motore di firma/busta o i profili.

[s1]: https://pst.giustizia.it/PST/it/paginadettaglio.page?contentId=ACC3429
[s1copy]: https://ca-salerno.giustizia.it/cmsresources/cms/documents/Provvedimento_DGSIA_del_02.08.2024.pdf
[rect1]: https://pst.giustizia.it/PST/it/paginadettaglio.page?contentId=ACC3493
[rect2]: https://pst.giustizia.it/PST/it/paginadettaglio.page?contentId=ACC3619
[s2]: https://pst.giustizia.it/PST/page/it/processo_telematico__comunicazione_per_le_software_house__aggiornamento_algoritmo_di_cifratura_dei_contenuti_della_busta_telematica__messa_in_produzione?contentId=NWS4539&modelId=4
[s3]: https://pst.giustizia.it/PST/it/paginadettaglio.page?contentId=ACC275
[s3live]: https://servizipst.giustizia.it/PST/it/pst_2_4.wp
[s4]: https://pst.giustizia.it/PST/it/paginadettaglio.page?contentId=ACC697
[s5]: https://pst.giustizia.it/PST/it/paginadettaglio.page?contentId=ACC4571
[s6]: https://pst.giustizia.it/PST/it/paginadettaglio.page?contentId=ACC5072
[s6news]: https://pst.giustizia.it/PST/page/en/processo_civile_telematico__comunicazione_alle_software_house_aggiornamento_specifiche_tecniche_deposito_atti_sicid_it_3?contentId=NWS5070&modelId=4
