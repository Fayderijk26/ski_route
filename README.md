# Skiroute

Routeplanner voor skigebieden, zoals Google Maps maar dan over pistes en liften.

## Openen
- **Online / telefoon:** https://fayderijk26.github.io/ski_route/
  - iPhone: open in Safari → deelknop → *Zet op beginscherm*.
  - Android: open in Chrome → ⋮ → *App installeren* / *Toevoegen aan startscherm*.
- **Op de computer:** dubbelklik op `index.html`.

## Op de berg
- Laad je skigebied vooraf (bijv. in het hotel op wifi). Het geladen gebied wordt bewaard, dus routes plannen werkt daarna ook zonder bereik. Stukken kaart die je al bekeken hebt blijven ook bewaard.
- Tik **▶ Start navigatie** voor live GPS: bovenin zie je de huidige stap, wat daarna komt en hoe lang nog. Raak je van de route af, dan rekent de app een nieuwe route uit.
- De pijl-knop rechtsboven toont/volgt je locatie.

## Bijwerken
Na wijzigingen: `git add -A && git commit -m "..." && git push` — na ~1 minuut staat de nieuwe versie online.

## Gebruik
1. Zoek een skigebied of kies er een uit de lijst. De pistes en liften worden opgehaald (10–30 sec).
2. Typ bij **Start (A)** en **Naar (B)** een piste of lift, op naam of nummer (bijv. `11` of `kandler`), en kies uit de lijst. Daarna kies je *bovenaan/onderaan* (piste) of *dalstation/bergstation* (lift). Tikken op de kaart kan ook.
3. Kies welke pistes je wilt skiën (groen/blauw/rood/zwart…), en **Snelste** of **Makkelijkste**.
4. Rechts op de kaart staat de route, links de stappen. Klik op een stap om erop in te zoomen.

Tips: met ◎ gebruik je je huidige locatie als start. Met *Pistes laden in huidig kaartbeeld* laad je elk gebied waar je naartoe scrollt.

## Bestanden
- `index.html` – de pagina
- `style.css` – opmaak
- `app.js` – kaart, zoeken en scherm
- `router.js` – pistenetwerk opbouwen en route berekenen
- `sw.js`, `manifest.webmanifest`, `icon*` – maken het een installeerbare app die offline werkt

## Beperkingen
- Tijden zijn schattingen (gemiddelde snelheid per pistekleur + 2 min wachten per lift).
- De app weet niet welke pistes/liften vandaag open zijn.
- De kwaliteit hangt af van de OpenStreetMap-data van het gebied.
