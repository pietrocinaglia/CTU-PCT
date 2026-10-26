# CTU PCT 0.20 — Firma e coerenza del firmatario

La scelta iniziale è sempre **Firma esterna**. I provider Aruba,
InfoCert e Namirial sono disattivati in una nuova configurazione.
Le impostazioni precedenti prive del nuovo campo di attivazione
conservano i dati configurati e richiedono l’attivazione esplicita.

In Impostazioni, aprire Configurazione Provider di Firma Remota,
selezionare **Attiva** per il provider desiderato, compilare i campi
che diventano visibili e salvare. Solo i provider attivi compaiono
nel menu di firma. Annullare la modifica non attiva il provider.
Disattivare il provider selezionato e salvare riporta la scelta
a Firma esterna. Anche le operazioni del motore di firma richiedono
un provider attivo.

Il testo dei campi e dei placeholder usa la stessa dimensione di 13 px.
La prima schermata richiede una sola spunta per accettare licenza
e avvertenze, compreso l’articolo 5. Le ricevute precedenti complete
restano valide se l’impronta dei testi non è cambiata.

## Codice fiscale e fonti

Il codice fiscale è obbligatorio nel profilo dell’app. Nell’archivio
ministeriale incluso, `base_v2/tipi-anagrafiche.xsd` definisce
`Soggetto/codiceFiscale` senza `minOccurs="0"` e il tipo CTU estende
Soggetto. `Professionista/DepositoSemplice` non richiede invece
direttamente l’intera anagrafica del CTU. L’obbligatorietà del profilo
va distinta dai campi presenti nell’XML del singolo evento.
Fonte: [XSD SICI pubblicati dal PST](https://pst.giustizia.it/PST/it/paginadettaglio.page?contentId=ACC4871),
archivio `config/schemas/XSD_SICI_20260508.zip`.

CAdES è un formato di firma e non garantisce, da solo, la presenza
di un codice fiscale italiano. [AgID, avvisi 9 e 14](https://www.agid.gov.it/sites/default/files/repository_files/avvisi_v.16.pdf)
descrive i prefissi `IT:` e `TINIT-` del campo serialNumber del soggetto
del certificato e segnala i limiti dell’obbligatorietà nel contesto europeo.
La lettura gestisce anche il prefisso precedente `TAXIT-` e il C.F.
privo di prefisso; altri identificativi non vengono trattati come C.F.

Le [specifiche PST, articolo 15](https://pst.giustizia.it/PST/it/paginadettaglio.page?contentId=ACC3429)
richiedono la firma di DatiAtto.xml e ammettono firme multiple parallele.
Il confronto con il profilo è un controllo locale aggiuntivo dell’app.

## Coerenza firmatario

Il controllo riguarda soltanto **DatiAtto.xml e l’atto principale**.
Usa i certificati dei firmatari effettivamente verificati dal motore
OpenSSL, anche con identificatore SKI; non usa tutti i certificati
semplicemente presenti nella busta di firma. In presenza di più firme,
la presenza del C.F. del profilo tra i firmatari di ciascun documento
è sufficiente. Gli allegati mantengono i controlli di integrità previsti
dall’app, senza confronto con il C.F. del profilo.

- **Corrispondenza:** spunta verde “Coerenza firmatario”.
- **C.F. leggibili tutti diversi:** generazione bloccata prima di scrivere
  i file della busta. Occorre correggere il profilo o le firme.
- **C.F. mancante o non riconoscibile:** avviso, nessuna spunta verde;
  la generazione resta possibile, con richiamo alla verifica manuale.

Il motore della busta ripete il confronto sui file al momento della
generazione e usa il C.F. del profilo salvato. L’esito compare in
`validation-report.json`. La verifica del contenuto firmato e del C.F.
non convalida catena di fiducia, revoca, qualifica del certificato o
accettazione del deposito. [OpenSSL, opzione -signer in verifica](https://docs.openssl.org/3.6/man1/openssl-cms/#verification-options)
documenta l’estrazione dei certificati dei firmatari verificati.
