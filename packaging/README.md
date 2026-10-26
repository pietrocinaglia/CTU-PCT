# Disposizione delle icone nel DMG

`dmg-layout.bin` contiene i metadati Finder che lo script copia nel DMG
con il nome `.DS_Store`. La finestra usa la vista a icone, con CTU PCT a
sinistra e il collegamento ad Applicazioni a destra. Il nome del volume
indica di trascinare l’app in Applicazioni.

Il file contiene soltanto impostazioni della finestra e posizioni delle
icone. Non include percorsi personali, dati di profilo o codice eseguibile.
È stato preparato con [ds_store](https://github.com/dmgbuild/ds_store),
strumento sotto licenza MIT. La libreria non è inclusa nell’app e non
serve per eseguire `build-mac-dmg.command`.

Il layout resta fuori dall’ASAR dell’applicazione. Lo script crea il
collegamento ad `/Applications` direttamente nel contenuto del DMG.
