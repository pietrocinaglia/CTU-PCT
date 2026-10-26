# Collaudo busta CTU PCT — 5 ottobre 2026

La v0.17.3 offre un controllo locale ripetibile e lascia distinto l’esito dei controlli ministeriali. Un confronto positivo dopo la decifratura dimostra che la cifratura conserva il messaggio e i file contenuti; non dimostra che il documento XML descriva correttamente il deposito o che il gestore PST accetti la busta.

1. Generare la busta con la v0.17.3 e conservare `Atto.msg`, `IndiceBusta.xml` e `validation-report.json`.
2. Nello step **Controllo e Generazione Busta**, premere **Collauda Atto.msg in locale** e selezionare il messaggio e la cartella dei risultati.
3. Controllare gli esiti nel report e aprire i file estratti per confrontarli con i documenti scelti.
4. Validare separatamente l’indice contro il DTD e DatiAtto contro gli XSD applicabili al registro e al tipo di atto.
5. Dopo l’abilitazione, collaudare il deposito sull’ambiente ministeriale di test.

Il collaudo locale crea una nuova cartella `COLLAUDO-LOCALE-*` con:

| File o cartella | Funzione |
|---|---|
| `destinatario-test.cert.pem` | Certificato autofirmato RSA-2048 con durata di 30 giorni |
| `destinatario-test.key.pem` | Chiave privata di test, permessi `0600` |
| `Atto-originale.msg` | Copia del messaggio selezionato |
| `Atto-test.enc` | Copia cifrata per il destinatario di test con lo stesso motore AES-256 della generazione |
| `Atto-decifrato.msg` | Messaggio recuperato usando la chiave privata di test |
| `contenuti/` | Parti MIME decodificate, con prefisso numerico per evitare sovrascritture |
| `verifica-locale.json` | SHA-256, dimensioni, confronti ed esiti |

La cartella ha permessi `0700`. Il test non cambia il certificato del tribunale nelle impostazioni, non modifica i file di ingresso e non trasmette documenti. La chiave consente di leggere soltanto la nuova copia cifrata per il test: non decifra un Atto.enc già cifrato per il tribunale. `Atto-test.enc` non va depositato.

I controlli automatici confrontano l’intero messaggio byte per byte e ogni parte MIME, segnalano nomi ripetuti e verificano la corrispondenza delle referenze `Nome` nell’indice. Il lettore accetta il MIME base64 generato dall’app. L’ispezione delle referenze non sostituisce la validazione XML con DTD/XSD. Firme qualificate, revoca e validazione delle marche temporali richiedono controlli separati.

Dal sorgente si può eseguire lo stesso comando:

```bash
npm run test:envelope -- "/percorso/Atto.msg" "/cartella/risultati"
```

Il comando termina con codice `1` se alcuni controlli non sono superati; il report resta disponibile quando il test ha potuto essere completato. Un errore di lettura o un MIME non riconoscibile viene segnalato senza dichiarare successo.

Il Ministero pubblica il **Model Office DGSIA SICID/SIECIC** per provare depositi e altri servizi. La procedura richiede una richiesta di abilitazione e la registrazione nel ReGIndE di test; per il deposito si usa la PEC mittente registrata. Il documento collegato dal PST è versione 10.0, aggiornato il 6 luglio 2023. I dettagli operativi vanno confermati nell’attivazione. [Procedura ufficiale](https://pst.giustizia.it/PST/resources/cms/documents/PCT_Test_esterni_v10_b_2.pdf)

Il [modulo ufficiale SICID/SIECIC](https://pst.giustizia.it/PST/it/paginadettaglio.page?contentId=ACC533) e la [pagina con procedura e certificati Model Office](https://pst.giustizia.it/PST/it/paginadettaglio.page?contentId=ACC530) sono pubblicati sul PST. La pagina collega un archivio denominato `Certificati_ModelOffice_20260116.zip`. Il suo contenuto e il modulo DOCX non sono stati acquisiti: download HTTPS bloccato dal certificato scaduto del dominio principale, risposta 404 dal dominio alternativo. Non sono stati inviati richieste di abilitazione o depositi.

Per il profilo attuale resta aperta la validazione degli XSD effettivamente applicabili, documentata nell’audit del 4 ottobre. Il test con certificato privato, la validazione degli schemi e il Model Office sono controlli complementari: insieme permettono di verificare il motore, la struttura e il comportamento del sistema ricevente prima di un deposito reale.
