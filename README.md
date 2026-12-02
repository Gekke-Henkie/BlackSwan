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
| **Open haard** | Via een URL (Shelly-relais, Homey/IFTTT-webhook, wifi-module van de haard) of via Home Assistant. |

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

De meeste open haarden kunnen niet doorgeven of ze aan staan, dus de app onthoudt wat hij zelf het laatst heeft gedaan. Zet iemand de haard met de afstandsbediening aan, dan staat het knopje nog op *Uit*.

## Goed om te weten

- **Sonos-groepen:** kies in de setup de speaker die de groep *leidt* (meestal die in de woonkamer). Als die speaker in een groep zit met een andere leider, weigert Sonos het commando.
- **Veiligheid:** de app heeft geen wachtwoord en is bedoeld voor het thuisnetwerk. Zet poort 8080 **niet** open in je router. Wil je hem onderweg gebruiken, gebruik dan bijvoorbeeld Tailscale of de VPN van je router.
- `config.json` bevat de Hue-sleutel en eventueel het Home Assistant-token en staat daarom in `.gitignore`.
