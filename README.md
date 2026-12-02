# Gezellig 🎵💡

Een simpele web-app voor het hele gezin: **één grote knop** zet de muziek (Spotify via Sonos) en de Hue-verlichting aan, en met nog een tik gaat alles weer uit. Daaronder staan losse knoppen voor muziek en lampen.

- Werkt op elke telefoon, tablet of computer in huis, zonder app-store en zonder inloggen.
- Kan als icoon op het beginscherm (Safari: *Deel → Zet op beginscherm*, Chrome: *⋮ → Toevoegen aan startscherm*).
- Alles stel je in via de app zelf (⚙︎ *Instellingen*): speaker, playlist, volume, Hue-ruimtes en sfeer.

## Hoe het werkt

De app draait op de **NAS** (of een Raspberry Pi) en praat rechtstreeks met Sonos en Hue binnen het thuisnetwerk. Er zijn geen accounts of cloud nodig. Iedereen op de wifi opent `http://<ip-van-de-nas>:8080`.

Muziek speelt een **Sonos-favoriet** af. Zet je Spotify-playlist daarom eerst in de Sonos-app bij de favorieten (*… → Toevoegen aan Mijn Sonos*).

## Installeren op de NAS (Docker)

### Synology (Container Manager)
1. Download deze repository als ZIP (GitHub: *Code → Download ZIP*) en pak hem uit in een gedeelde map, bijvoorbeeld `docker/gezellig`.
2. Open **Container Manager → Project → Maken**.
3. Kies als pad `docker/gezellig`. Hij vindt dan zelf `docker-compose.yml`. Geef het project de naam `gezellig` en klik op *Volgende* en *Gereed*. De eerste keer bouwt hij de app, dat duurt een minuutje.
4. Open `http://<ip-van-de-nas>:8080` en tik op **⚙︎ Instellingen**.

### QNAP (Container Station) / andere NAS
*Applications → Create*, plak de inhoud van `docker-compose.yml` en zet de bestanden in dezelfde map. Op de commandoregel: `docker compose up -d`.

De instellingen worden bewaard in de map `data/` naast `docker-compose.yml`. Is poort 8080 op de NAS al bezet, pas dan `PORT` aan in `docker-compose.yml`.

### Bijwerken
Zet de nieuwe bestanden in dezelfde map (de map `data/` blijft staan) en kies in Container Manager bij het project *Actie → Bouwen*.

## Eerste keer instellen
1. **Muziek:** kies de speaker (de app zoekt ze zelf) en de playlist. Stel ook het volume in.
2. **Lampen:** het IP-adres van de Hue Bridge wordt meestal vanzelf ingevuld. Loop naar de bridge, druk op de ronde knop en tik binnen 30 seconden op **Koppelen**. Kies daarna de ruimtes en eventueel een sfeer, bijvoorbeeld *Gedimd*.
3. **Opslaan**, en klaar.

Geef de NAS, de Sonos-speaker en de Hue Bridge in de router (UniFi: *Fixed IP Address*) een **vast IP-adres**.

## Alternatief: Raspberry Pi of andere computer
Je hebt Node.js 18 of nieuwer nodig (Raspberry Pi 2 of nieuwer). Daarna:
```bash
npm start            # → http://<ip>:8080, verder instellen via ⚙︎ Instellingen
```
Automatisch starten: zie `deploy/gezellig.service`. `npm run demo` laat de app zien zonder iets te schakelen.

## Goed om te weten

- **Sonos-groepen:** kies in de setup de speaker die de groep *leidt* (meestal die in de woonkamer). Als die speaker in een groep zit met een andere leider, weigert Sonos het commando.
- **Veiligheid:** de app heeft geen wachtwoord en is bedoeld voor het thuisnetwerk. Zet poort 8080 **niet** open in je router. Wil je hem onderweg gebruiken, gebruik dan bijvoorbeeld Tailscale of de VPN van je router.
- `config.json` bevat de Hue-sleutel en staat daarom in `.gitignore`.

## Extra: open haard (optioneel)

De app kan ook een open haard bedienen. Dat stel je in via `npm run setup` of in `data/config.json`.


**Mertik Maxitrol wifi-module** (bijvoorbeeld Element4): de app praat rechtstreeks met de module in de haard via poort 2000. Er is geen cloud en geen Home Assistant nodig.
```json
"fireplace": { "type": "mertik",
  "host": "192.168.178.60",
  "flameHeight": 8,
  "offMode": "off" }
```
- `flameHeight` (1–12, optioneel): vlamhoogte. Die wordt ongeveer een minuut na het aansteken ingesteld.
- `offMode`: `"off"` zet alles uit, ook de waakvlam. `"standby"` laat de waakvlam branden, zodat de haard de volgende keer sneller aan is.
- De app leest uit de module of de haard echt brandt, dus ook als iemand de afstandsbediening gebruikt.
- `npm run setup` zoekt de module zelf in het netwerk. In de UniFi-app heet hij vaak iets als *Mertik*, *WiFi module* of *ESP*.

Het protocol komt uit de community-integratie [jkfran/mertik-fireplace-wifi-ha](https://github.com/jkfran/mertik-fireplace-wifi-ha). Mertik ondersteunt dit niet officieel. Gebruik is op eigen risico; de veiligheid van de haard zelf blijft geregeld door de gasregelaar.

**Shelly-relais** (Gen1):
```json
"fireplace": { "type": "http",
  "on":  { "url": "http://192.168.1.60/relay/0?turn=on" },
  "off": { "url": "http://192.168.1.60/relay/0?turn=off" } }
```

**Shelly Gen2/Plus**: `http://<ip>/rpc/Switch.Set?id=0&on=true` en `...&on=false`.

**Home Assistant** (bijvoorbeeld een Mertik/Dru/Faber-integratie of een slimme stekker):
```json
"fireplace": { "type": "homeassistant",
  "url": "http://homeassistant.local:8123",
  "token": "<long-lived access token>",
  "entity_id": "switch.open_haard" }
```

**Webhook met POST en body**:
```json
"on": { "url": "https://…", "method": "POST", "headers": { "Content-Type": "application/json" }, "body": { "state": "on" } }
```

Bij de URL- en Home Assistant-varianten: de meeste open haarden kunnen niet doorgeven of ze aan staan, dus de app onthoudt wat hij zelf het laatst heeft gedaan. Zet iemand de haard met de afstandsbediening aan, dan staat het knopje nog op *Uit*.

