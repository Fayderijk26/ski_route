# Skiroute

Routeplanner voor skigebieden, zoals Google Maps maar dan over pistes en liften.

## Openen
Dubbelklik op `index.html` (opent in je browser). Je hebt internet nodig: kaart en pistedata komen van OpenStreetMap.

## Gebruik
1. Zoek een skigebied of kies er een uit de lijst. De pistes en liften worden opgehaald (10–30 sec).
2. Klik op de kaart voor je **start (A)**, en nog een keer voor je **bestemming (B)**.
3. Kies welke pistes je wilt skiën (groen/blauw/rood/zwart…), en **Snelste** of **Makkelijkste**.
4. Rechts op de kaart staat de route, links de stappen. Klik op een stap om erop in te zoomen.

Tips: met ◎ gebruik je je huidige locatie als start. Met *Pistes laden in huidig kaartbeeld* laad je elk gebied waar je naartoe scrollt.

## Bestanden
- `index.html` – de pagina
- `style.css` – opmaak
- `app.js` – kaart, zoeken en scherm
- `router.js` – pistenetwerk opbouwen en route berekenen

## Beperkingen
- Tijden zijn schattingen (gemiddelde snelheid per pistekleur + 2 min wachten per lift).
- De app weet niet welke pistes/liften vandaag open zijn.
- De kwaliteit hangt af van de OpenStreetMap-data van het gebied.
