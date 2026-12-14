# Kom igång med en egen kopia (på svenska)

Den här guiden är för en familj som vill köra en egen Kinwall från den här forken, med svenska,
röstassistenten och väggskärmen. Allt gratis utom det som står under [Kostar pengar](#kostar-pengar).
Räkna med en kväll.

Din kopia är helt din egen. Ingen data, inga nycklar och inga inställningar följer med från den du
forkade från: de ligger hos Cloudflare och i databasen, inte i koden.

## 1. Forka på GitHub

1. Skapa ett gratis konto på [github.com](https://github.com) om du inte har ett.
2. Öppna forken du fått länk till och tryck **Fork** uppe till höger, sedan **Create fork**.

Vill du ha nya funktioner senare: öppna din fork och tryck **Sync fork → Update branch**. Cloudflare
bygger om av sig själv.

## 2. Lägg upp den på Cloudflare

1. Skapa ett gratis konto på [cloudflare.com](https://dash.cloudflare.com/sign-up).
2. Gå till **Compute (Workers) → Workers & Pages → Create → Import a repository**, koppla GitHub och
   välj din fork. Låt allt stå som det står och tryck **Deploy**. Första bygget tar några minuter.
3. Gå till din nya Worker → **Settings → Variables and Secrets** och lägg till två saker som
   **Secret**:
   * `ENCRYPTION_KEY`: en slumpad nyckel på 32 byte i base64. Skapa den med `openssl rand -base64 32`
     (Mac, Linux eller Git Bash) eller i PowerShell 7 med
     `[Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))`.
     **Spara en kopia** någonstans säkert: utan den måste alla kalendrar kopplas om.
   * `ADMIN_API_KEY`: ett långt lösenord du hittar på själv. Det blir din installationskod.
4. Adressen står under **Settings → Domains & Routes**, något i stil med
   `https://kinwall.ditt-namn.workers.dev`.

## 3. Första gången du öppnar den

Öppna adressen **på din telefon** (inte på väggskärmen). En guide tar dig igenom resten:

1. Tryck **Use your ADMIN_API_KEY instead** och klistra in ditt `ADMIN_API_KEY`.
2. Skapa en nyckel (passkey) för telefonen och spara återställningskoderna.
3. Familjens namn, tidszon och vilka som bor hemma, vuxna och barn.
4. Vad ni vill använda (sysslor, mat, listor…) och några första sysslor.

Byt språk till svenska under **Inställningar → Allmänt → Språk** om guiden visas på engelska.

Barn som bor hos er varannan vecka: **Inställningar → Familj → Bortadagar → Varannan vecka**. Då
växlar skärmen av sig själv. Hela guiden finns på engelska i [setup-wizard.md](setup-wizard.md).

## 4. Koppla Google-kalendern

Enklast, om ni bara vill **se** kalendern: i Google Kalender, öppna kalenderns inställningar och
kopiera **Hemlig adress i iCal-format**. Klistra in den under **Inställningar → Kalendrar och kopplingar**, välj
**Prenumerera på en länk**.

Vill ni kunna **lägga in** händelser från skärmen (och låta röstassistenten göra det) behövs en egen
Google-app, ungefär tio minuter: följ [Google-guiden](../calendars/google.md).

## 5. Väggskärmen

Allt om att sätta upp skärmen står i [Put it on the wall](put-it-on-the-wall.md). Kort:

1. Öppna adressen på väggskärmen och tryck **Ställ in med en kod**.
2. På telefonen: **Inställningar → Åtkomst → Lägg till en enhet med en kod**, skriv koden och välj
   **Alla (delad skärm)**.
3. En Windows-dator (till exempel en Surface): installera Kinwall som app i Chrome (ikonen
   **Installera** i adressfältet) och kör, i PowerShell:

   ```
   powershell -ExecutionPolicy Bypass -File starta-vaggskarm.ps1 -Adress https://kinwall.ditt-namn.workers.dev
   ```

   Då startar Kinwall i helskärm varje gång datorn startar. Skriptet ligger i `scripts/windows/`; ladda
   ner hela forken med **Code → Download ZIP** på GitHub.

## 6. Valfria tillägg

Allt det här går att hoppa över. Nycklar läggs alltid in som **Secret** under din Workers
**Settings → Variables and Secrets** (inte i koden). Efter varje ny nyckel: vänta en minut och ladda om
sidan.

| Vad | Vad du gör | Mer |
|---|---|---|
| **Röstassistenten** (pandan) | Secret `OPENAI_API_KEY` från [platform.openai.com](https://platform.openai.com/api-keys) för samtal med rösten. `ANTHROPIC_API_KEY` från [platform.claude.com](https://platform.claude.com) om ni även vill ha frågor och svar i text. | [assistant.md](../using/assistant.md) |
| Assistentens namn och vad den vet om er | **Inställningar → Allmänt → Röstassistent**: skriv ett namn (den vaknar på "Hej" + namnet) och några meningar om familjen, till exempel vad hunden heter. Tomt = den heter Konrad. | |
| Väckord på väggen | Öppna pandans ⚙ på väggskärmen och slå på väckordet. | [assistant.md](../using/assistant.md) |
| **Philips Hue** | Egen app på developers.meethue.com, secrets `HUE_CLIENT_ID` och `HUE_CLIENT_SECRET`, sedan **Inställningar → Kalendrar och kopplingar → Philips Hue**. | [hue.md](../integrations/hue.md) |
| **Sonos** | Egen app på developer.sonos.com, secrets `SONOS_CLIENT_ID` och `SONOS_CLIENT_SECRET`, sedan **Inställningar → Kalendrar och kopplingar → Sonos**. | [sonos.md](../integrations/sonos.md) |
| **Spotify** (kräver Premium) | Egen app på developer.spotify.com, secrets `SPOTIFY_CLIENT_ID` och `SPOTIFY_CLIENT_SECRET`, sedan **Inställningar → Kalendrar och kopplingar → Spotify**. | [spotify.md](../integrations/spotify.md) |
| Spotify på Sonos | På väggskärmens Windows-dator: `scripts/windows/installera-sonos-hjalpare.ps1`. | [sonos.md](../integrations/sonos.md#any-spotify-music-on-sonos-from-the-wall-screen) |
| Brasa på tv:n (Chromecast) | På väggskärmens Windows-dator, från samma mapp som `kinwall-cast.py`: `scripts/windows/installera-cast-hjalpare.ps1`. | [sonos.md](../integrations/sonos.md#a-fireplace-on-the-tv) |
| Busstider (SL) | **Inställningar → Allmänt → Avgångar**. Ingen nyckel behövs. | [general.md](../settings/general.md#departures) |
| Väder | **Inställningar → Allmänt → Väder**: skriv er ort. | |

Hue, Sonos och Spotify visar själva den adress (redirect URI) som ska in i appen ni skapar hos dem.
Den måste stämma exakt, med `https://` och er egen adress.

Kör PowerShell-skripten som vanlig användare. Om Windows frågar om brandväggen: tillåt privata
nätverk.

## Kostar pengar

* Röstassistenten: OpenAI tar betalt per minut samtal. Tio minuter om dagen blir ungefär 100 kr i
  månaden ([assistant.md](../using/assistant.md) har aktuella siffror). Taket sätts med variabeln `ASSISTANT_VOICE_MINUTES` (minuter per dag,
  60 om inget anges).
* Frågor i text via Claude: några öre styck, högst `ASSISTANT_DAILY_LIMIT` om dagen (100).
* Cloudflare, GitHub, Google-kalendern, Hue, Sonos, SL och vädret: gratis.

Alla inställningar för servern finns i [configuration.md](../self-hosting/configuration.md).

## Om något krånglar

* Sidan säger att den inte är installerad: vänta tills Cloudflares första bygge är klart
  (**Deployments**) och ladda om.
* Installationskoden fungerar inte: kontrollera att `ADMIN_API_KEY` är sparad som Secret och att du
  klistrat in exakt samma text.
* Pandan syns inte: ingen `OPENAI_API_KEY` eller `ANTHROPIC_API_KEY` är inlagd än.
* Mer: [troubleshooting.md](../self-hosting/troubleshooting.md).
