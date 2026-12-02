# Gezellig 🔥🎵💡

Een simpele web-app voor het hele gezin: **één grote knop** zet de muziek (Spotify via Sonos), de open haard en de Hue-verlichting aan, en met nog een tik gaat alles weer uit. Daaronder staan drie kleine knoppen om elk apparaat los te bedienen.

- Werkt op elke telefoon, tablet of computer in huis, zonder app-store en zonder inloggen.
- Kan als icoon op het beginscherm (Safari: *Deel → Zet op beginscherm*, Chrome: *⋮ → Toevoegen aan startscherm*).
- Geen externe pakketten: alleen Node.js 18 of nieuwer is nodig.

## Hoe het werkt

Sonos en Hue zijn alleen binnen het thuisnetwerk te bedienen. Daarom draait er een klein servertje **thuis** (Raspberry Pi, NAS, oude laptop of een computer die altijd aan staat). Iedereen op de wifi opent daarna `http://<ip-van-dat-apparaat>:8080`.

| Onderdeel | Hoe |
|---|---|
| **Muziek** | Speelt een **Sonos-favoriet** af. Zet je Spotify-playlist in de Sonos-app bij *Mijn Sonos / favorieten*; daarna kan de app hem starten. Volume wordt eerst op een vaste stand gezet. |
| **Lampen** | Hue Bridge (lokaal). Kies één of meer ruimtes/zones en eventueel een scène, bijvoorbeeld *Gedimd*. |
| **Open haard** | **Mertik Maxitrol wifi-module** (Element4, Faber, DRU, …) rechtstreeks, of via een URL (Shelly, webhook) of Home Assistant. |

## Installeren

```bash
git clone <deze repo> && cd BlackSwan
npm run setup     # zoekt Sonos en Hue, koppelt Hue (knop op de bridge indrukken), vraagt naar de open haard
npm start         # → http://<ip>:8080
```

Eerst even kijken zonder iets te schakelen? `npm run demo`.

Je kunt `config.json` ook met de hand maken; zie `config.example.json`.

### Automatisch starten (Raspberry Pi / Linux)

```bash
sudo cp deploy/gezellig.service /etc/systemd/system/   # pas User en WorkingDirectory aan
sudo systemctl enable --now gezellig
```

Geef het apparaat in je router een **vast IP-adres**, dan blijft de link op ieders telefoon werken.

## Open haard: voorbeelden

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

## Goed om te weten

- **Sonos-groepen:** kies in de setup de speaker die de groep *leidt* (meestal die in de woonkamer). Als die speaker in een groep zit met een andere leider, weigert Sonos het commando.
- **Veiligheid:** de app heeft geen wachtwoord en is bedoeld voor het thuisnetwerk. Zet poort 8080 **niet** open in je router. Wil je hem onderweg gebruiken, gebruik dan bijvoorbeeld Tailscale of de VPN van je router.
- `config.json` bevat de Hue-sleutel en eventueel het Home Assistant-token en staat daarom in `.gitignore`.
