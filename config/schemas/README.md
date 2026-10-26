# Schemi ministeriali inclusi

L’archivio `XSD_SICI_20260508.zip` è conservato byte per byte come acquisito dal [collegamento ministeriale](https://pst.giustizia.it/PST/resources/cms/documents/XSD_SICI_20260508.zip), pubblicato nella pagina [XSD SICI del 12 maggio 2026](https://pst.giustizia.it/PST/it/paginadettaglio.page?contentId=ACC4871).

SHA-256: `c59c825e1c55350e11c327ddd3f74160237bd6bf55cb9083ecf3dca43330cc0b`.

All’avvio l’app importa questo archivio soltanto se non è già disponibile una selezione XSD locale valida. Un’importazione manuale valida mantiene la precedenza anche ai successivi avvii. L’app non recupera né aggiorna gli XSD tramite rete.

L’importazione normalizza nella copia locale i separatori dei percorsi degli schemi, verifica le dipendenze e compila il profilo `sicid_v2/Professionista.xsd`. Il grafo CTU risultante ha SHA-256 `5b53954ebc25ddc7ad589c4aca59d88d602a9526c5e1dcaa688e70d064e463e3`.

L’archivio identifica il rilascio di maggio 2026, già validato nel collaudo. La sua inclusione non dimostra che sia l’ultimo rilascio in esercizio. Gli aggiornamenti vengono applicati soltanto tramite importazione manuale dalle Impostazioni.
