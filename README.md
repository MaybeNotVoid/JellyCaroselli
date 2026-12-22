# SeerrHomeCarousel (JellyCaroselli)

Plugin per Jellyfin (`10.11.11+` e `12.0.0+`) che aggiunge nella Home screen di Jellyfin:
- i caroselli di **Nuovi Film** e **Nuove Serie TV** da SeerrFin (apre il modale di SeerrFin al clic)
- i caroselli di **Film consigliati per te** e **Serie TV consigliate per te** basati sulla cronologia e sui preferiti dell'utente, mostrando solo titoli **già presenti su Jellyfin** e aprendo direttamente la scheda nativa di Jellyfin al clic.

## Prerequisiti
Sul server Jellyfin devono essere installati e attivi:
1. **File Transformation** (`IAmParadox27`)
2. **SeerrFin** (`varunaditya-plus/SeerrFin`) configurato con la tua istanza Seerr/Jellyseerr

## Installazione tramite Repository GitHub
1. Apri Jellyfin → **Pannello Controllo** → **Plugin** → **Repository** → **+ Nuovo repository**.
2. Inserisci:
   - **Nome repository:** `SeerrHomeCarousel`
   - **URL:**
     ```text
     https://raw.githubusercontent.com/MaybeNotVoid/JellyCaroselli/main/manifest.json
     ```
3. Vai in **Catalogo**, cerca **SeerrHomeCarousel** e clicca **Installa**.
4. Riavvia Jellyfin.

## Configurazione
In **Pannello Controllo** → **Plugin** → **SeerrHomeCarousel** puoi personalizzare:
- Abilitazione e titoli dei caroselli Film / Serie TV (Seerr)
- Abilitazione e titoli dei caroselli **Film consigliati** e **Serie TV consigliate** (solo titoli non visti presenti nella libreria Jellyfin, con opzione per mostrare `"Simile a ..."`)
- Sorgente Seerr (`upcoming`, `trending`, `popular`, `top-rated`)
- Numero massimo di elementi per carosello (`5 - 50`)
- Posizione nella Home (`Subito dopo "I miei media"`, `In cima`, `In fondo`)
- Opzione per nascondere i titoli già disponibili su Jellyfin
