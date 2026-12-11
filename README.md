# Piste

Eén app voor op de berg, met twee tabs:

- **Skiroute**: navigeren over pistes en liften, zoals Google Maps. Je zoekt een piste of lift, krijgt een kaartje met info en kiest tussen twee routes (snelste of makkelijkste). Daarna start je navigatie met live GPS.
- **Skitrack**: houdt je skidag bij. Je ziet live je snelheid en topsnelheid, ski-km, liften, runs en hoogtemeters. Elke afdaling wordt herkend, met de naam van de piste. Je kunt je dag terugkijken als replay en een afbeelding delen. Ook zie je vrienden live op de kaart en staat er een ranglijst.

Online: https://fayderijk26.github.io/ski_route/

## Op je iPhone zetten
Open de link in **Safari** → deelknop → **Zet op beginscherm**. Open daarna altijd via dat icoon.

## Op de berg
- **Laad je skigebied vooraf**, bijvoorbeeld in het hotel op wifi. Pistes en de kaart die je bekeken hebt blijven bewaard, dus het werkt ook zonder bereik.
- **Tracken:** de iPhone stopt met GPS bijhouden voor web-apps zodra het scherm op slot gaat. Daarom houdt Piste het scherm aan tijdens het tracken. Tik op **Zwart scherm** om batterij te sparen: het scherm wordt dan helemaal zwart en een zwart scherm kost op een iPhone bijna geen stroom. Neem bij een lange dag een powerbank mee.
- Druk op **Stop** door de knop 1 seconde vast te houden, zodat je niet per ongeluk stopt.

## Account en vrienden (Supabase)
Inloggen gaat met een code die je per e-mail krijgt, dus zonder wachtwoord. Zonder account werkt alles ook, maar dan blijven je skidagen alleen op je telefoon.

**Eenmalig instellen in Supabase** (project `ylfbrvdngsmxonqheshp`):
1. **SQL Editor** → plak de inhoud van `supabase/schema.sql` → **Run**.
2. **Authentication → URL Configuration**:
   - *Site URL*: `https://fayderijk26.github.io/ski_route/`
   - *Redirect URLs*: voeg `https://fayderijk26.github.io/ski_route/**` toe.
3. **Authentication → Emails → Templates**: zet in de templates *Magic Link* én *Confirm signup* de code in de mail, bijvoorbeeld:
   `<h2>Je Piste-code: {{ .Token }}</h2>`
   Dit is nodig omdat de link uit de mail in Safari opent en niet in de app op je beginscherm. Met de code log je gewoon in de app zelf in.

Vrienden toevoegen: Skitrack → Vrienden → Beheren. Deel je eigen code of typ de code van een vriend.

## Bijwerken
`git add -A && git commit -m "..." && git push`. Na ongeveer een minuut staat de nieuwe versie online.

## Bestanden
- `index.html`: de pagina
- `css/app.css`: opmaak (donker thema)
- `js/router.js`: pistenetwerk opbouwen en routes berekenen
- `js/analyze.js`: GPS-track omzetten in runs, liften en statistieken
- `js/map.js`: kaart (MapLibre), reliëf, 3D en eigen locatie
- `js/area.js`: skigebied laden (OpenStreetMap via Overpass)
- `js/route.js`: Skiroute-tab
- `js/track.js`: Skitrack-tab
- `js/share.js`: replay en deelafbeelding
- `js/cloud.js`, `js/account.js`: Supabase, inloggen en vrienden
- `js/app.js`: tabs en het veegbare paneel
- `sw.js`, `manifest.webmanifest`, `icon*`: maken het een installeerbare app die offline werkt
- `supabase/schema.sql`: database-opzet

## Beperkingen
- Routetijden zijn schattingen: een gemiddelde snelheid per pistekleur plus 2 minuten wachten per lift.
- De app weet niet welke pistes en liften vandaag open zijn.
- De kwaliteit hangt af van de OpenStreetMap-gegevens van het gebied.
- Gaat het scherm toch op slot, dan mist de track dat stuk.
