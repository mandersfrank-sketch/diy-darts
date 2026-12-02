# DIY Darts: autoscoring met je telefoon

Een webapp (HTML + JavaScript, zonder installatie) die je telefooncamera gebruikt om darts op je bord te herkennen. De scores komen draadloos op je iPad/tablet binnen.

- `index.html`: startpagina
- `camera.html`: open je op de telefoon die naar het bord kijkt
- `board.html`: open je op de iPad (het scorebord)
- `js/geom.js`: bordmaten, kalibratie (homografie) en scoreberekening
- `js/detect.js`: dartherkenning (verschilbeeld, tip zoeken, herkennen dat de darts eruit zijn gehaald)
- `js/game.js`: 301/501/701, bust, double out, uitgooisuggesties, gemiddelden
- `js/net.js`: verbinding telefoon ↔ tablet (WebRTC via PeerJS)

## Online zetten via Vercel (stappenplan)

De camera werkt alleen via **https**, daarom zet je het online. Er is geen build-stap nodig.

**Stap 1: map uitpakken**
Pak `diy-darts.zip` uit op je laptop. Je krijgt een map `diy-darts` met daarin `index.html`, `camera.html`, `board.html`, `README.md` en de mappen `css` en `js`.

**Stap 2: nieuwe GitHub-repository aanmaken**
Ga naar github.com → rechtsboven **+** → **New repository**.
- Repository name: `diy-darts`
- Public of Private: allebei goed
- "Add a README file": **niet** aanvinken
- Klik **Create repository**.

**Stap 3: bestanden uploaden naar GitHub**
Klik op de pagina van je nieuwe repository op **uploading an existing file**. Sleep de **inhoud** van de map `diy-darts` erin: dus `index.html`, `camera.html`, `board.html`, `README.md`, en de mappen `css` en `js`. Niet de map `diy-darts` zelf, anders komt alles een niveau te diep te staan. Klik onderaan op **Commit changes**.

**Stap 4: project aanmaken in Vercel**
Ga naar vercel.com → **Add New…** → **Project**. Kies bij "Import Git Repository" je repository `diy-darts` en klik **Import**.

**Stap 5: instellingen in Vercel**
Op het configuratiescherm:
- Project Name: `diy-darts` (of iets anders, dat wordt je link)
- Framework Preset: **Other**
- Root Directory: `./` (laat staan)
- Build Command: leeg laten (staat er iets, zet dan de schakelaar "Override" aan en maak het veld leeg)
- Output Directory: leeg laten (staat er iets, zet dan "Override" aan en maak het veld leeg)
- Install Command: leeg laten
- Environment Variables: niets toevoegen

Klik **Deploy**. Na ongeveer 20 seconden krijg je een link, bijvoorbeeld `https://diy-darts.vercel.app`.

**Stap 6: openen**
- iPad: open de link → **Scorebord** → vul de spelers in → **Start**. Linksboven staat een code van 4 letters.
- Telefoon: open dezelfde link → **Camera** → vul de code in → **Verbind** → **Start camera** → sta cameratoegang toe.
- Tip: in Safari kun je via Deel → "Zet op beginscherm" van beide pagina's een app-icoon maken.

## Opstelling en kalibratie

1. Zet de telefoon **stevig vast** (statief of houder), op ongeveer 1 tot 1,5 m van het bord, iets schuin van onder of van opzij, zodat hij niet in de weg zit en het hele bord in beeld heeft. Als de telefoon beweegt, moet je opnieuw kalibreren.
2. Tik op de **buitenkant van de dubbelring**, precies in het midden van de **20, 6, 3 en 11** (in die volgorde).
3. Versleep de 4 punten tot de groene lijnen precies op de draden liggen. Slepen gaat expres langzaam, en het vergrootglas helpt je om precies te mikken. Klik daarna **Kalibratie opslaan**.
4. Het bord moet leeg zijn als je opslaat. Wacht op "✅ Klaar, gooi maar!".

## Spelen
- Gooi, en elke pijl verschijnt op het scorebord. Gooi pas als de vorige pijl is herkend (dat duurt ongeveer een halve seconde).
- Haal je darts weg. Zodra je weer uit beeld bent, ziet hij dat het bord leeg is en gaat de beurt automatisch naar de volgende speler.
- Fout herkend? Tik op het scorebord op die pijl en kies de juiste score. Een pijl gemist? Gebruik **＋ Dart handmatig** of **Mis (0)**.

## Als het niet goed werkt
| Probleem | Oplossing |
|---|---|
| Pijlen worden niet herkend | Zet de schuif **Gevoeligheid** lager (bijvoorbeeld 20). Zorg voor meer licht. |
| Er worden "spookpijlen" herkend | Zet de gevoeligheid hoger (bijvoorbeeld 40). Kijk of er geen flikkerende lamp of bewegende schaduw is. |
| De score zit er steeds één ring of één segment naast | Kalibreer opnieuw en zet de punten nauwkeuriger. |
| Hij pakt de verkeerde kant van de dart als punt | Kies bij "Richting van de dartpunt in beeld" handmatig de richting. |
| Geen verbinding | Beide apparaten moeten internet hebben. Klik op de iPad op "Nieuwe code" en vul die opnieuw in. |
| Darts weghalen wordt niet herkend | Gebruik de knop **✋ Darts weggehaald** of **Volgende speler**. |

Zet **Debug** aan om in het rood te zien wat de detectie als "veranderd" ziet, en gebruik **Testmodus** om je kalibratie te controleren door op het beeld te tikken.

## Hoe het werkt (voor je portfolio)
1. **Kalibratie → homografie.** De 4 aangetikte punten koppelen bekende plekken op het bord (in mm) aan pixels in het camerabeeld. Daarmee rekent een 3×3-matrix elke pixel om naar een positie op het bordvlak, waardoor een schuine camerahoek geen probleem is.
2. **Verschilbeeld.** Elk rustig beeld wordt vergeleken met het rustige beeld van vóór de worp, met correctie voor de automatische belichting van de camera. De pixels die veranderd zijn, vormen de nieuwe dart.
3. **Tip zoeken.** Met een PCA bepaalt hij de lengterichting van de vlek. De dunne kant is de punt, want de flight is breder. De punt zit in het bordvlak, dus de homografie geeft de exacte plek op het bord.
4. **Score.** Met de afstand tot het midden (ring) en de hoek (segment) volgt de score, op basis van de officiële bordmaten.
5. **Uittrekken/uitvallen.** Een grote verandering betekent dat er een persoon voor het bord staat. Lijkt het beeld daarna weer op het lege bord, dan zijn de darts eruit gehaald.

Beperkingen: één camera ziet een pijl soms niet goed als hij achter een andere pijl zit, of als de punt verborgen is. Commerciële systemen gebruiken daarom 3 camera's.
