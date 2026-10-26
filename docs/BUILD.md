# CTU PCT 0.20 — Creazione del pacchetto macOS

La build deve essere eseguita su macOS con Node.js 22.12.0 o successivo.
Avviare `build-mac-app.command`, che richiama
`build-mac-universal-light.command`. Il risultato è `CTU PCT.app` e
`CTU-PCT-macOS-Universal-Light-v0.20.zip` nella cartella del progetto.

Il progetto usa versioni esatte di @electron/packager 20.3.0 e
Electron 44.5.1. Gli script controllano le versioni installate e usano
`npm ci` quando occorre installarle. Il Packager viene richiamato
direttamente dal progetto. Il lock contiene 51 dipendenze di sviluppo,
nessuna dichiarata deprecata. Gli strumenti di sviluppo non sono
inclusi nell’ASAR dell’applicazione.

Lo staging contiene soltanto sorgenti applicativi, configurazione,
risorse e testi delle licenze. La build esegue i test e i controlli
prima del packaging, unisce arm64 e x86_64 e mantiene un ASAR condiviso.
Le localizzazioni del runtime sono limitate a italiano e inglese.

L’icona ICNS è generata dalla master approvata e copiata nel nome
indicato dall’Info.plist. I testi originali di Electron e i notice
Chromium sono copiati dentro Resources; la build si interrompe se
mancano. Le licenze dei componenti mantengono le condizioni originali.

La compilazione verificata mantiene attive le segnalazioni e aggiunge
`--trace-deprecation`. Non usa opzioni per nascondere warning o
deprecazioni. I log della compilazione, i risultati dei test e i
controlli del bundle sono inclusi in `Evidenze-v0.20`.

Il bundle non ha firma Developer ID né notarizzazione Apple. Le due
architetture sono verificate con `lipo`; l’avvio dell’eseguibile
compilato in modalità Node è verificato su Apple Silicon. Il collaudo
dell’interfaccia carica i file del vero app.asar nel runtime Electron,
con dati isolati. Non modifica il profilo personale dell’utilizzatore.
