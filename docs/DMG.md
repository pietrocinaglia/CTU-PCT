# CTU PCT 0.20 — Installazione con DMG

Il DMG contiene `CTU PCT.app` a sinistra e **Applicazioni** a destra.
Applicazioni è un collegamento alla cartella `/Applications` del Mac:
trascinare l’app sul collegamento ne copia il bundle nella destinazione.
È il flusso di [installazione raccomandato da Apple](https://developer.apple.com/library/archive/technotes/tn2206/).

Per installare, aprire `CTU-PCT-v0.20.dmg`, trascinare l’app, espellere il
volume e avviare la copia da Applicazioni. Le avvertenze sono quelle
aggiornate della 0.20 e richiedono la conferma unica prima delle
operazioni dell’app.

## Rigenerare il DMG

Aprire `build-mac-dmg.command` nella cartella dei sorgenti. Lo script
compila la .app Universal, esegue i controlli e prepara
`CTU-PCT-v0.20.dmg` nella stessa cartella.

Se è già disponibile la .app compilata corretta, si può creare soltanto
il DMG con:

```sh
bash ./build-mac-dmg.command --use-existing-app
```

Lo script prepara una cartella temporanea, copia la .app, crea il
collegamento ad Applicazioni e inserisce i metadati della finestra Finder.
Genera un’immagine UDZO compressa in sola lettura e ne verifica l’integrità.
La cartella temporanea viene rimossa al termine, anche in caso di errore.

Sui macOS che lo supportano usa `diskutil image create from`; sulle
versioni precedenti usa `hdiutil create`. Con `diskutil` prepara prima
un’immagine temporanea ASIF, inserisce i metadati Finder nel volume,
lo espelle e genera il DMG compresso. Questo preserva la disposizione
delle icone anche quando la copia iniziale esclude `.DS_Store`.
Il layout è già incluso:
non serve installare librerie per costruire il DMG. Il nome del volume
indica di trascinare l’app in Applicazioni.

Il formato DMG non aggiunge firma Developer ID o notarizzazione Apple.
Questi rimangono requisiti distinti per la distribuzione. La costruzione
e il controllo del DMG non copiano automaticamente l’app in Applicazioni.
