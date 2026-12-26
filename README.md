# ioBroker.vis-3d

3D-Visualisierung für ioBroker: Gebäude direkt im Browser mit einem Wand-Editor aufbauen (oder einen Grundriss nachzeichnen), Stockwerke in 3D erkunden und später Objekte mit Datenpunkten verknüpfen.

> **Status:** frühe Entwicklungsphase – noch nicht im ioBroker-Repository, Installation direkt von GitHub (siehe unten).

## Installation in ioBroker

Voraussetzungen: der **web**-Adapter ist installiert (vis-3d wird von ihm unter `/vis-3d/` ausgeliefert) und Node.js ist mindestens 20.19 bzw. 22.12 (`node -v`; ggf. `iob nodejs-update`).

**Über den Admin (empfohlen):**

1. Admin → *Adapter* → Symbol mit der Katze („Installieren aus eigener URL“) → Reiter *Benutzerdefiniert*
2. URL eintragen: `https://github.com/schgucke87/iobroker.vis-3d/tree/release` → *Installieren*
3. Bei *vis-3d* in der Adapterliste mit **+** eine Instanz anlegen (sie legt den Speicherort für die Projektdateien an
   und nimmt Benachrichtigungen entgegen – ein kleiner Prozess, der nur dafür läuft)

Der Branch `release` enthält das fertig gebaute Frontend (automatisch von einer GitHub Action bei jedem Push auf `main`
erzeugt) – bei der Installation wird nichts gebaut und es werden keine Build-Werkzeuge geladen.
Die Adresse ohne `/tree/release` funktioniert auch, baut das Frontend dann aber bei der Installation selbst.

Ein **Update** ist derselbe Weg: URL erneut installieren, danach die Seite im Browser neu laden. Das Projekt bleibt erhalten.
Seit 0.76.0 hat die Instanz einen eigenen Prozess (für die Benachrichtigungen): nach dem Update sollte sie unter *Instanzen*
grün laufen – falls nicht, einmal mit ▶ starten.

**Alternativ per Konsole:**

```bash
iob url https://github.com/schgucke87/iobroker.vis-3d/tree/release
iob add vis-3d
```

Danach:

- Ansicht: `http://<ioBroker-IP>:8082/vis-3d/index.html`
- Editor: `http://<ioBroker-IP>:8082/vis-3d/index.html?edit=1`
- „✎ Bearbeiten“ (Ansicht) und „👁 Ansicht“ (Editor) wechseln im **selben Fenster**; eine noch nicht gespeicherte Änderung
  wird vorher geschrieben. Ein neues Fenster gibt es nur mit Strg/⌘-Klick oder Mittelklick.

**Unterstützte Browser:** aktuelle Browser sowie ältere Wandtablets ab Safari 15 / iPadOS 15 (z. B. iPad Air 2), Chrome/Edge ab 100, Firefox ab 100. Ältere Geräte mit wenig Speicher (2 GB) können bei großen Projekten mit vielen 3D-Modellen an ihre Grenzen kommen (auf Tablets wählt die Grafikqualität „Automatisch“ bereits die sparsame Stufe).

Das Projekt und importierte Modelle werden im ioBroker-Dateisystem unter `vis-3d.0/main/` gespeichert – alle Browser und Tablets sehen denselben Stand.

Wird die App nicht von ioBroker ausgeliefert (eigener Webserver, Dev-Server) oder mit `?demo` aufgerufen, läuft sie mit simulierten
Demo-Datenpunkten und speichert im Browser. Kommt sie von ioBroker, der Server antwortet aber nicht (z. B. als installierte App
aus dem Zwischenspeicher), zeigt sie **„Keine Verbindung zu ioBroker“** und versucht es selbst erneut (oder auf Wunsch die Demo).
Beim Start zeigt ein Ladebildschirm, was gerade passiert (App laden, verbinden, Projekt laden); bricht die Verbindung im
Betrieb ab, erscheint oben ein Hinweis, bis sie wieder steht. Laden danach noch 3D-Modelle nach, zeigt unten am Rand eine kleine Leiste
„Lade 3D-Modelle · 5 von 12“ den Fortschritt (und kurz, falls Modelle nicht geladen werden konnten).

Ist ein Stockwerk gewählt, zeigt die Ansicht nur dessen Labels (Räume, Werte, Türschlösser, Roboter …) – und alle, auch die
sonst von Wänden verdeckten; in der Gebäude- und Explosionsansicht und beim Rundgang verdecken Wände sie wie bisher.

## Funktionen (aktueller Stand)

**Wand-Editor (2D)**
- Wände zeichnen mit Fangen auf Eckpunkte, Wände (T-Anschluss), Raster, 15°-Winkel und Fluchtlinien zu anderen Punkten
- Länge beim Zeichnen eintippen + Enter
- Kreuzende Wände werden automatisch geteilt
- Räume werden automatisch aus geschlossenen Wandzügen erkannt (inkl. Fläche); Name, ioBroker-Raum (`enum.rooms.*`) und Bodenfarbe pro Raum
- Türen und Fenster auf Wände setzen und entlang der Wand verschieben
- Eckpunkte und Wände verschieben, Punkte zusammenführen
- Saubere Gehrungen an Ecken und T-Stößen
- Grundriss-Bild als Vorlage laden, Maßstab über zwei Punkte kalibrieren
- Das darunterliegende Stockwerk wird gestrichelt eingeblendet
- Rückgängig / Wiederholen (Strg+Z / Strg+Y)

**Dach & Dachboden**
- Dachformen: Satteldach, Walmdach, Pultdach, Zeltdach, Flachdach – mit Neigung, Dachüberstand, Firstrichtung und Farbe
  (Ziegel-Optik, Flachdach mit Kies)
- Das Dach gehört zu einem Geschoss und liegt auf dessen Wänden: Außenwände wachsen bis unters Dach (Giebel schließen sich
  von selbst), Innenwände werden an der Schräge abgeschnitten
- „+ Dachboden mit Dach“ legt ein Dachgeschoss mit 1 m Kniestock entlang der Außenwände und Satteldach an –
  darin können Räume, Wände und Möbel wie in jedem anderen Geschoss angelegt werden
- Wird das Geschoss ausgewählt, hebt sich das Dach ab und blendet aus; in der Gebäudeansicht ist es geschlossen
- **Dachfenster** und **Gauben** (Schleppgaube, Satteldachgaube) – im Dach-Abschnitt hinzufügen, im Grundriss verschieben;
  sie sitzen automatisch auf der Dachschräge. Mit Fensterkontakt-Datenpunkt zeigen sie offen/gekippt an
- **PV-Anlage** („+ PV-Anlage“, auch auf Flachdächern aufgeständert): Module nebeneinander/Reihen, Hoch- oder Querformat
  und Modulleistung einstellbar, kWp wird berechnet; über der Anlage schwebt die aktuelle PV-Leistung
  (Gesamtleistung oder ein eigener Datenpunkt je Feld, z. B. ein String)
- Im 2D-Plan zeigen gestrichelte Linien Dachrand und First/Grate

**Keller & Garten**
- „+ Keller“: Geschoss unter dem Erdgeschoss mit dessen Außenwänden; wird es ausgewählt, blendet das Gelände aus
- „+ Garten / Außenbereich“: Außenbereich auf Geländehöhe. Mit dem Werkzeug **Bereich** (B) Flächen umranden
  (unsichtbare Grenzen) – jede geschlossene Fläche ist ein Bereich wie ein Raum: z. B. zwei Terrassen, Wege, Beete,
  mit Name, Belag (Pflaster, Holzterrasse, Naturstein, Kies, Rasen …), ioBroker-Raum, Temperatur und Vorschlägen;
  Mauern o. Ä. mit dem Werkzeug Wand; Objekte außerhalb der Bereiche stehen auf dem Gelände (nicht mehr in der Luft)
- **Nebengebäude mit Dach** (Gartenhaus, Garage, Carport-Schuppen): Wände im Garten ziehen, den entstandenen Raum
  anklicken und im Abschnitt **Dach** eine Dachform wählen (Sattel-, Walm-, Pult-, Zelt- oder Flachdach, Neigung,
  Überstand, First, Farbe). Das Dach liegt nur auf diesem Raum, seine Wände wachsen bis unters Dach; es hebt sich wie
  das Hausdach ab, wenn der Garten ausgewählt wird, und schwebt in der Explosionsansicht

**Skizze (S)**
- Eigene Objekte direkt im 2D-Plan zeichnen, z. B. am Grundriss-Bild entlang: Umriss Punkt für Punkt klicken
  (Startpunkt, Doppelklick, Enter oder Rechtsklick schließt ihn; Länge tippen + Enter; Rücktaste nimmt den letzten
  Punkt zurück) oder ein Rechteck aufziehen – mit Raster- und Wandfang
- Drei Arten: **Block** (massiv: Arbeitsplatte, Schrank, Podest, Mauer), **Rahmen** mit Füllung (Hochbeet, Pool,
  Sandkasten) und **Hecke**; Höhe, Randstärke und Füllung in der Eigenschaften-Leiste, Farben pro Material
- Eine Skizze ist ein normales Objekt: verschieben, drehen, skalieren, Verhalten (ioBroker) und Rückgängig wie bei Möbeln

**Nachbarhaus (N)**
- Einfache Platzhalter-Häuser, z. B. die Nachbarbebauung (wirft Schatten, verdeckt die Sonne): Rechteck aufziehen
  oder den Grundriss klicken, wie bei der Skizze
- Traufhöhe frei oder per Knopf 1/2/3 Geschosse, **Satteldach**, **Walmdach** oder **Flachdach**, Dachneigung,
  First drehen; Fassade und Dach farblich anpassbar. Am besten im Garten anlegen, dann stehen sie auf dem Gelände

**Modelle & Einrichtung**
- Import von GLB/glTF, OBJ (+MTL), FBX und STL per Dateiauswahl oder Drag & Drop; Texturen und .bin-Dateien einfach mit auswählen
- Import-Dialog mit 3D-Vorschau: Einheit (automatisch erkannt: m/cm/mm/Zoll), Z-up-Korrektur, Drehen, Zielmaße
- Modelle werden normalisiert (Meter, Y oben, Drehpunkt unten mittig, Front +Z) und als GLB gespeichert, inkl. Vorschaubild
- Eingebaute Grundausstattung (Sofa, Sessel, Tische, Stuhl, Bett, Schrank, Küche, Kühlschrank, TV, Leuchten, Pflanze …)
- Platzieren in 2D oder 3D: Möbel docken mit der Rückseite an nahe Wände an, Wandobjekte hängen an der Wand, Deckenleuchten an der Decke
- Verschieben/Drehen in 2D (Ziehen, R) und 3D (Gizmo), Größe, Höhe, Duplizieren (Strg+D)
- Projekt-Export enthält die importierten Modelle

**ioBroker-Anbindung**
- Verbindung über den web-Adapter (Websocket), Live-Werte per Abo nur für die verwendeten Datenpunkte
  - nach einem Verbindungsabbruch und beim Zurückkehren auf die Seite (Tablet aufgeweckt, App wieder im Vordergrund)
    werden alle Werte neu gelesen – was sich zwischendurch geändert hat, steht sofort richtig da
- Datenpunkt-Browser mit Suche (Name, ID, Rolle), Filter nach Raum (`enum.rooms`) und Rolle, Live-Werten; zeigt beim Öffnen
  alle Datenpunkte, die zur Funktion passenden (z. B. Rauchmelder beim Feld „Rauchmelder“) stehen oben
- **Bibliothek**: über „⋯“ an jedem Objekt **duplizieren** (auch eingebaute Modelle – die Kopie ist ein eigenes Objekt,
  z. B. für eine andere Farbe), **umbenennen** und **exportieren**: als vis-3d-Objekt (`.vis3d-asset`, mit Name, Kategorie,
  Befestigung und Möbel-Editor-Daten; per „Modell importieren“ oder Drag & Drop wieder einlesen) oder als GLB für Blender & Co.
- **Verhalten** an jedem Objekt, auch an importierten Modellen:
  - *Leuchten*: echte Lichtquelle + leuchtende Teile, Schalter oder Dimmer, optional mit Ein/Aus-Datenpunkt und
    **Lichtfarbe aus Datenpunkten** (RGB, Farbton/Sättigung, Farbtemperatur in Kelvin oder Mired, CIE xy, R/G/B einzeln) – z. B. für Philips Hue
  - *Färben*: Farbe zwischen zwei Werten (z. B. Heizkörper nach Temperatur)
  - *Sichtbarkeit*, *Bewegen/Drehen* (z. B. Garagentor)
  - *Wert anzeigen*: Messwert-Label über dem Objekt mit Name, frei einstellbarer Einheit, Nachkommastellen,
    eigenen Texten für wahr/falsch, Höhe und Farbe; mehrere Labels stapeln sich
  - *Klick-Aktion*: in der Ansicht antippen → umschalten, Wert setzen oder erhöhen
  - *Menü beim Antippen*: in der Ansicht fliegt ein 2D-Menü vom Objekt auf; im **Menü-Designer** werden Schalter,
    Taster (Wert beim Drücken/Loslassen), Regler, Messwerte und Texte frei auf einem Raster platziert
    (ziehen, Größe an der Ecke), mit Symbol und Farbe; „Ausprobieren“ bedient es schon im Editor;
    „⭐ Zu Favoriten“ übernimmt ein Element ins Favoriten-Menü. Auf dem Smartphone als Vollbild: Widgets über ein
    Auswahlfeld hinzufügen, Titel/Spalten unter „⚙ Optionen“, das Raster passt sich der Breite an; Wischen scrollt,
    kurz gedrückt halten und ziehen verschiebt ein Widget, der Punkt unten rechts ändert die Größe
  - *Haushaltsgerät* (Waschmaschine, Trockner, Spülmaschine) im Menü und in den Favoriten: Status, **Restlaufzeit**,
    Endzeit („fertig 15:16“), Fortschrittsring und Programm. Status als Text (Home Connect, Miele, LG: Run, Finished,
    Pause, Hauptwäsche, Fertig …), als An/Aus oder als Leistung einer Mess-Steckdose (über Schwellwert = läuft).
    Restlaufzeit in Sekunden, Minuten, Stunden, „1:25“, [h, m], ISO-Dauer oder als Endzeitpunkt; der Designer zeigt,
    was erkannt wird. 1×1 nur Symbol + Restzeit, ab 2 Spalten mit Endzeit und Programm, ab 2 Zeilen mit Ring.
    Läuft das Gerät, dreht sich die Trommel und das Symbol wackelt; ist am Gerät „weniger Bewegung“ eingestellt (z. B.
    Windows: Animationseffekte aus), dreht sie sich langsamer und das Symbol pulsiert, statt stillzustehen.
  - *Wetterstation* im Menü und in den Favoriten: liest die Werte eines lokalen Wetterskripts (Standard-Ordner
    `0_userdata.0.wetter.` – Ist-Wetter mit Symbol, Prognose, Temperatur- und Drucktendenz, Regen heute, Warnungen wie
    Frost/Sturm/Starkregen) und die Sensoren der Station (Temperatur, Feuchte, Wind, optional Regenzähler, Luftdruck,
    Taupunkt, Feinstaub, Helligkeit). Ein Tipp öffnet den **Verlauf aus dem History-Adapter** für Tag/Woche/Monat/Jahr –
    ein Diagramm je Messgröße (Temperatur mit Taupunkt und Tiefst-/Höchstwert-Fläche, Regen als Menge je
    Stunde/Tag/Monat aus dem Zähler), mit gemeinsamem Fadenkreuz, min/Ø/max und Blättern. Optional passt sich der
    **Hintergrund dem Wetter** an (sonnig, heiter, bewölkt, Regen, Gewitter, Schnee, Nebel, Nacht).
    Die **Prognosen** des Skripts (allgemein mit Regen-/Gewitterwahrscheinlichkeit, Abend, Nacht mit Tiefstwert und
    Nebelwahrscheinlichkeit, Temperaturtrend) stehen in der Kachel ab 3 Zeilen Höhe und oben im Verlaufsfenster.
    3×3 zeigt alles, 3×2 alles außer den Prognosezeilen, 2×2 das Wichtigste mit Prognose, Abend und Nacht (Warnungen
    als Symbole), 1×1 Symbol und Temperatur.
  - *Menüs direkt in der Ansicht bearbeiten*: Objekt-, Raum- und Tür-Menüs (eigene Elemente) sowie die Favoriten haben
    in der Ansicht einen **✎**, der den Menü-Designer öffnet. „Fertig“ speichert ins Projekt – dabei wird der neueste
    gespeicherte Stand gelesen, damit Änderungen aus dem Editor auf einem anderen Gerät erhalten bleiben. Abschaltbar
    unter Gestaltung → Favoriten („Menüs und Favoriten in der Ansicht bearbeiten“), z. B. für Wandtablets.
  - *Sichtbarkeit per Datenpunkt* (jedes Widget in Menüs, Favoriten und im Systemplan): „Sichtbar abhängig von“ +
    Bedingung (an/wahr, aus/falsch, gleich bzw. ungleich einem Wert). Ausgeblendete Elemente lassen ihren Platz frei;
    im Editor bleiben sie halbtransparent mit 🚫 sichtbar. Solange der Datenpunkt keinen Wert hat, wird angezeigt.
  - *Thermostat* im Menü (und in den Favoriten): Solltemperatur auf einem Ring mit − / + (mehrfaches Tippen wird
    gesammelt und einmal geschrieben), Ist-Temperatur darunter; mit Ventil-/Heizt-Datenpunkt wird es orange und zeigt 🔥.
    Minimum, Maximum und Schrittweite einstellbar; bei einer Zeile Höhe kompakt ohne Ring.
    Optional ein **Modus-Datenpunkt**: der Modus-Knopf wechselt zwischen 🔥 Heizen und ❄️ Kühlen (und Auto/Aus, wenn dafür
    Werte eingetragen sind); die Werte (Text oder Zahl, z. B. `heat`/`cool` oder `1`/`3`) werden passend zum Gerät eingetragen,
    der Designer zeigt die Werteliste des Datenpunkts (`common.states`) an. Im Kühlbetrieb wird das Element blau
  - *Kamerabilder* im Menü (und in den Favoriten), Antippen zeigt das Bild groß: Quelle **Kamera-Adapter**
    (cameras.0 – Kamera aus der Liste wählen, neues Bild alle n Sekunden über die ioBroker-Verbindung, auch für Kameras mit
    Anmeldung), **MJPEG-Stream** (URL, läuft live) oder **Bild-URL** (wird alle n Sekunden neu geladen). RTSP können
    Browser nicht abspielen: die Kamera dafür im Kamera-Adapter als RTSP-Kamera anlegen oder einen MJPEG-Umsetzer
    (z. B. go2rtc) verwenden. Läuft die Visualisierung über https, blockiert der Browser http-Kameraadressen.
- **Ansicht & Kamera** (Editor, Stockwerk-Panel): Neigung der Kamera für Stockwerk, Raum, Gebäude und
  Explosionsdarstellung (0° = von oben), Abstand der Stockwerke in der Explosionsdarstellung (40–250 %), wahlweise Blickrichtung beibehalten statt bildschirmfüllend zu drehen; wahlweise **Labels an den Stockwerken** (in Gebäude- und Explosionsansicht steht neben jedem Stockwerk sein Name, antippen zeigt das Stockwerk) und/oder die **Stockwerk-Buttons rechts ausblenden** – dann führt ein **Home-Button** unten in der Mitte zurück zum ganzen Gebäude; **beim Öffnen** der Ansicht: Gebäude, dann
  Explosionsdarstellung (Standard) / nur Gebäude / Explosionsdarstellung sofort / ein Stockwerk / ein **gespeicherter
  Kamerapunkt** („📷 Kamera speichern“ übernimmt den Blick der 3D-Ansicht im Editor)
- **Saugroboter live**: Verhalten *Saugroboter (Position)* an einem Objekt (Bibliothek: *Saugroboter*, *Saugroboter-Station*) –
  das Objekt fährt in der Ansicht an die Position, die der Roboter meldet, dreht sich in Fahrtrichtung und zieht auf Wunsch
  eine Spur. Datenpunkt z. B. `dreame.0.<Gerät>.map.robot` (`[x, y]` in mm); auch `{"x":…,"y":…}` oder getrennte x/y-Datenpunkte
  (Roborock, Ecovacs …). Die Roboterkarte hat eigenen Nullpunkt und ist oft gedreht/gespiegelt, darum wird sie **kalibriert**:
  bei Dreame „🗺 Räume vom Roboter laden“ – die Räume der Roboterkarte werden nach Namen (oder Raumtyp) den Räumen des Stockwerks
  zugeordnet –, sonst „📍 Roboter steht hier“ an zwei weit entfernten Stellen. Feinjustieren (Verschieben/Drehen) möglich;
  im Editor zeigt ein blauer Ring die berechnete Position. Pro Stockwerk ein Roboter mit seiner Karte
  - **Steuerung**: unter „Steuerung & Status“ (bei Dreame mit „⚙ Dreame-Steuerung einrichten“ automatisch ausgefüllt)
    Status- und Akku-Datenpunkt (Label über dem Roboter, z. B. „Saugt · 🔋 72 %“; Zahlen werden über `common.states`
    bzw. die Dreame-Statusliste benannt) und Befehle (Saugen, Pause, Stopp, Zur Station, Finden – mit `true` ausgelöst).
    Roboter antippen öffnet das Menü
  - **📍 Hinfahren**: danach auf den Boden tippen – der Punkt wird über die Kalibrierung in Roboter-Koordinaten umgerechnet
    und an `remote.go-to-point.x/y` geschrieben, dann `start`; eine orange Fahne markiert das Ziel
  - **Saugen / Wischen**: Modus, Saugkraft und Wassermenge als Knöpfe im Menü und in der Leiste beim Räume-/Zonenwählen
    (Dreame: `remote.cleaning-mode`, `remote.suction-level`, `remote.water-volume`; die Werte kommen aus `common.states`,
    englische Dreame-Namen werden übersetzt). Beim reinen Saugen ist „Wasser“ ausgeblendet, beim reinen Wischen „Saugkraft“.
    Die Einstellungen werden direkt vor jedem Start noch einmal geschrieben
  - **🧹 Räume reinigen**: Räume im Plan antippen (oder in der Leiste wählen), „Starten“ setzt die Raumschalter
    (`remote.custom-room-cleaning.map-N.…`, nach Namen/Raumtyp zugeordnet) und startet
  - **▭ Zone reinigen**: zwei gegenüberliegende Ecken auf dem Boden antippen (mehrere Zonen möglich, ↶ nimmt die letzte
    Ecke zurück). Die Zone wird so angezeigt, wie der Roboter sie reinigt (Rechteck in seiner eigenen Karte), und als
    Zonenreinigung an `remote.start-custom-clean` geschickt (Status 19, mit Saugkraft und Wasser). Braucht die Kalibrierung.
    Die Zonen bleiben (blau umrandet) im Plan stehen, bis der Roboter fertig ist: sobald er nach der Zonenreinigung wieder
    „Bereit“ oder „Lädt“ meldet (auch über ein Neuladen der Seite hinweg; startet er nicht binnen 2 Minuten, verschwinden sie)
  - Menüelement **Saugroboter** (Menü-Designer, Favoriten): Status, ▶ ⏸ 🏠 ⏹ und ab zwei Zeilen Höhe Hinfahren/Räume/Zone
  - **Fehler und unterbrochene Aufgaben**: meldet der Roboter einen Fehler (Datenpunkt „Fehler“ in der Einrichtung; beim
    Dreame-Adapter automatisch `status.error`, Texte aus der Werteliste bzw. den deutschen Texten des Adapters), zeigen
    Label, Kachel und Menü rot „⚠ Frischwassertank leer“ statt des Status, und er erscheint im Systemstatus. Eine
    unterbrochene Reinigung (Dreame `status.task-status` 6–9, „… pausiert“) heißt „Reinigung unterbrochen“ statt „Standby“.
    Saugt er wieder, gilt ein im Datenpunkt stehengebliebener Fehler als erledigt
- **Musik (Squeezebox)**: Menüelement **Musik** für Player des Adapters `squeezeboxrpc` (Lyrion / Logitech Media Server,
  Squeezebox, piCorePlayer …) – Player im Menü-Designer wählen (gefunden unter `squeezeboxrpc.N.Players.<Name>`) oder den Pfad
  eintragen. Cover (auch unscharf als Hintergrund), Titel, Interpret · Album bzw. Sender, Fortschritt (läuft zwischen den
  Meldungen des Adapters weiter), ⏮ ⏯ ⏭, Zufall und Wiederholen (reihum aus → Playlist/Titel → Alben/Playlist), Ein/Aus,
  Lautstärke; ab drei Zeilen Höhe bis zu 6 Preset-Tasten (`btnPreset_N`), bei einer Zeile kompakt mit ⏯ und ⏭
  - **Großer Player**: Antippen des Widgets (außerhalb der Knöpfe) oder ⤢ öffnet ein Fenster mit großem Cover (auch
    unscharf als Hintergrund), Titel, Interpret · Album, Fortschritt zum **Spulen** (über `cmdGeneral` → `time`),
    großen Tasten, Lautstärke (auch ± 5), Presets, Favoriten und Bibliothek; Leertaste = Play/Pause, Esc schließt.
    Am PC/Tablet quer Cover links, hochkant darüber, auf dem Handy bildschirmfüllend
  - **Allgemeines Widget**: mit „Player im Widget wählbar“ wählt man den Player in der Ansicht – über den Namen im Widget
    (▾, bei einer Zeile über das Cover). Alle gefundenen Player stehen zur Wahl; der im Designer gewählte ist nur der
    Start-Player (sonst der erste gefundene). Jedes Gerät merkt sich seine Wahl – ideal für den Startbildschirm
  - **Noch nicht bereit** sieht das Widget aus wie ein getrennter Player: gedimmt, Bedienung gesperrt, Platzhalter statt
    Titel und eine Statuszeile – „Suche Player …“, „Kein Player gefunden“, „Player nicht erreichbar“ (Datenpunkte bleiben
    stumm), „Player getrennt“ (`Connected` = 0), „ioBroker getrennt“ oder „Kein Player gewählt“. Es erholt sich von selbst:
    die Player werden nach jeder neuen Verbindung zu ioBroker und, solange keiner gefunden ist, alle 30 s neu gesucht;
    meldet sich der Player wieder, erscheint er ohne Neuladen
  - **⭐ Favoriten** des Servers (die der Adapter unter `squeezeboxrpc.N.Favorites` anlegt, mit Ordnern; im Adapter
    „Favoriten verwenden“ einschalten): ▶ spielt über `cmdPlayFavorite`, ＋ hängt an (`favorites playlist add`)
  - **📚 Bibliothek**: Interpreten → Alben → Titel, alle Alben, Playlists und Suche. Abgefragt wird mit den Befehlen der
    Server-CLI (`artists`, `albums`, `titles`, `playlists`, `… search:`) per `sendTo(<Instanz>, "cmdGeneral", {cmdArray})`;
    abgespielt mit `playlistcontrol cmd:load|add album_id:/artist_id:/track_id:/playlist_id:` über den `cmdGeneral`-Datenpunkt
    des Players. Cover kommen direkt vom Server (Adresse aus den Adapter-Einstellungen) – der Browser muss ihn erreichen,
    und unter https blockiert er http-Bilder
- **Energie-Widgets** (Menüs, Favoriten, Startseite; Datenpunkte aus Gestaltung → Energiefluss):
  - **Energiefluss**: das Flussbild der Energiekarte (PV, Netz, Haus, Akku mit Ladestand), skaliert auf die Kachel; ab
    4 Zeilen Höhe darunter bzw. ab 5 Spalten Breite daneben die Zähler von heute. Antippen öffnet die Auswertung
  - **PV-Anlage**: aktuelle Leistung mit Anteil an der Spitzenleistung (kWp aus den aufs Dach gezeichneten Modulen oder
    im Widget eingetragen), ab 3×2 ein Balken, wohin der Strom gerade fließt (Haus / Akku / Netz), dazu Ertrag heute
    (aus den PV-Zählern) und Autarkie; nachts „keine Erzeugung“. Auch kompakt als 2×1 oder 1×1
- **Haustür-Widget**: Schloss (ioBroker `switch.lock`: true = entriegelt, umkehrbar), optional Türkontakt und Türöffner.
  Zustand farbig: grün verriegelt, orange entriegelt, rot offen. 1×1 Zustand – ein Tipp öffnet das Tür-Menü wie in der
  3D-Ansicht (Zustand, Abschließen, Aufschließen, Türöffner); 2×1 mit
  🔒 🔓 🚪; ab 2 Zeilen mit großem Türöffner. Aufschließen und Öffnen fragen einmal nach („Wirklich?“, abschaltbar),
  der Türöffner bleibt gedrückt, solange man hält.
- **Jalousie-/Rollladen-Widget**: Position (0 = zu, 100 = offen, umkehrbar, eigener Maximalwert), optional Stopp und
  Lamellen. Ein Fenster zeigt, wie weit der Behang unten ist. 1×1 ein Tipp öffnet das Rollladen-Menü wie in der
  3D-Ansicht (Auf, Stopp bzw. Halb, Zu, Position, mit Lamellen-Datenpunkt auch die Lamellen); breiter ▲ ■ ▼; ab
  2 Zeilen das Fenster ziehen, um die Höhe zu setzen, und ein Regler für die Lamellen.
- **Unraid-Widget** (Adapter [unraid](https://github.com/ingel81/ioBroker.unraid), Instanz wählbar): 1×1 CPU-Last mit
  Statuspunkt, 2×1 CPU/RAM, ab 3×2 zusätzlich Array-Belegung, Platten (Temperatur, 💤 = schläft, rot bei Fehler oder zu
  heiß), Paritätsprüfung, laufende Container/VMs und Updates, ab 3×3 die Container mit Start/Stopp. Antippen öffnet die
  Details (Übersicht, Platten, Docker, VMs) mit Start, Stopp, Neustart und Update (Stoppen/Neustart/Update mit
  Rückfrage), „Alle aktualisieren“ und Link zur Weboberfläche; „Nur anzeigen“ blendet die Knöpfe aus. Platten-Fehler,
  zu heiße Platten, ein nicht gestartetes Array, Paritätsfehler und ungelesene Alarme erscheinen im **Systemstatus**
- **Rollläden per Fenster**: Fenster mit Rollladen-Datenpunkt antippen → Menü mit Auf, Halb (oder Stopp, wenn ein
  Stopp-Datenpunkt eingetragen ist), Zu und Positionsregler; wahlweise schaltet Antippen direkt auf/zu
- **Türen**: Schloss- und Türöffner-Datenpunkt an der Tür; Antippen der Tür → Menü mit Türstatus, Schlosszustand,
  Abschließen/Aufschließen und Türöffner (Taster); über der Tür zeigt 🔒/🔓 den Schlosszustand (im Label-Filter ausblendbar); **eigene Elemente** im Tür-Menü (Kamera, Klingel, Licht … – „☰ Eigene Elemente gestalten“ unter Schloss & Türöffner)
  erscheinen unter Schloss und Türöffner, das Menü öffnet auch das Schloss-Symbol; ein kleines Zeichen am Schloss zeigt, dass es mehr gibt
- **Eigenes Symbol für Menüs**: statt ☰ am Raum-Label, am Objekt oder an der Tür ein eigenes Zeichen (Emoji), mit Schnellauswahl
- **Emoji-Wähler** in allen Symbol-Feldern (Menü-Symbol, Widgets, Register der Startseite, Stockwerk-Buttons, Systemplan):
  😀 neben dem Feld öffnet ihn – Kategorien (Haus & Räume, Geräte, Licht & Energie, Wetter, Sicherheit, Personen & Tiere,
  Symbole), Suche mit deutschen Begriffen („licht“, „tür“, „wasser“ …), oben die zuletzt verwendeten und passende
  Vorschläge; „↺ Standard“ entfernt das eigene Symbol. Auf dem Handy als Leiste von unten. Eintippen geht weiterhin
- **Gestaltung**-Reiter in aufklappbaren Bereichen (Himmel & Sonne, Wetter & Schnee, Favoriten, Energiefluss, Zählerstände,
  Haus & Grundstück), jeweils mit dem aktuellen Stand in der Kopfzeile; welche offen sind, merkt sich der Browser
- **Eigenschaften-Leiste** ebenso gegliedert: oben was ausgewählt ist (Wand, Fenster, Raum, Objekt, Stockwerk …), darunter
  aufklappbare Bereiche wie Maße & Lage, Farben, Fensterkontakt, Rollladen oder Verhalten mit einer Kurzinfo (z. B. „verknüpft“)
- **Startbildschirm** (Gestaltung → Startbildschirm): die Ansicht öffnet wie bisher mit dem **3D-Gebäude** oder mit
  einer **2D-Startseite aus Widgets** (frei gestaltet wie die Favoriten, bis 8 Spalten, Zellen füllen die Bildschirmbreite;
  Kopf mit Titel, Datum/Uhrzeit, ✎ zum Bearbeiten direkt in der Ansicht und „🧊 3D“). Das Widget **Stockwerke** (auch in
  Menüs und Favoriten nutzbar) zeigt je Stockwerk einen Button (und optional „Gebäude“): antippen blendet die Startseite
  aus und die Kamera fliegt wie gewohnt auf das Stockwerk. Optional **zweispaltig** schon ab 2 Zellen Breite (Symbol über
  dem Namen, lange Namen mit Silbentrennung; bei ungerader Anzahl nimmt „Gebäude“ die ganze erste Zeile). **Symbole**
  je Button (Gebäude und jedes Stockwerk) frei wählbar – Emoji eintippen oder aus der Schnellauswahl, „∅“ für keins,
  leer = Standard – oder alle aus mit „Symbole auf den Buttons“. Der **Home-Button** unten bringt die Startseite zurück.
  Im Designer der Startseite: **„⭐→🏠 Favoriten übernehmen“** kopiert die Favoriten-Widgets auf freie Plätze,
  **„🏠→⭐ Widgets in die Favoriten“** umgekehrt (doppelte werden übersprungen). **„Spalten an das Gerät anpassen“**:
  auf schmalen Bildschirmen weniger Spalten (Zellen mind. ~76 px), die Widgets rücken in Lesereihenfolge nach, breite
  Widgets nehmen dann die ganze Breite. **Register**: die Startseite kann mehrere Seiten haben (z. B. Übersicht, Licht,
  Klima, Musik) – oben als Reiter mit Symbol und Name, auf Tablet/Handy auch per Wischen nach links/rechts. Verwaltet unter
  Gestaltung → Startbildschirm (Überschrift, Register mit Symbol/Name, gestalten, ↑↓ sortieren, löschen) oder direkt in der
  Ansicht: „＋“ neben den Reitern legt ein Register an, ✎ bearbeitet das gezeigte (dort auch „Register löschen“). Die
  bisherige einzelne Seite wird beim zweiten Register zur „Übersicht“. Kommt die App (installierte Web-App oder Tab) nach mindestens einer Minute im
  Hintergrund wieder nach vorn, öffnet sie wie bei einem Neustart wieder die Startseite – nicht die zuletzt gezeigte 3D-Ansicht.
  **Hintergrund**: ein Regler (0–100 %) stellt ein, wie stark der Hintergrund der Startseite deckt – darunter scheint das
  3D-Gebäude durch (die Bedienleisten der 3D-Ansicht treten dabei zurück). Wahlweise wird das Gebäude dahinter
  weichgezeichnet, damit die Widgets gut lesbar bleiben.
- **Widgets gruppieren** (in allen Menüs, den Favoriten und auf der Startseite):
  - **Gruppe**: ein Rahmen mit Symbol, Überschrift und Zusammenfassung („2 von 5 an“, „Ø 21,4 °C“ aus den Messwerten in °C
    und Thermostaten), optional mit Taste **„Alle aus“** für die Schalter darin. Die Höhe richtet sich nach dem Inhalt;
    auf schmalen Geräten bleibt die Gruppe zusammen, ihre Widgets rücken innerhalb nach. **Kompakt** (Häkchen oder die
    Gruppe im Designer eine Reihe kleiner ziehen): die Überschrift bekommt keine eigene Reihe, z. B. 2 Reihen hoch mit
    2-reihigen Widgets darin
  - **Ordner**: eine Kachel mit Symbol, Name und Zusammenfassung (blau, solange etwas an ist); antippen öffnet die
    Widgets als Popup – spart Platz, gut fürs Handy. Ab 2 Spalten Breite optional mit ⏻ „Alle aus“
  - **Überschrift**: eine Zeile mit Symbol und Titel über die Widgets darunter
  - Im Designer: „✎ Inhalt gestalten“ öffnet einen eigenen Designer für die Widgets der Gruppe bzw. des Ordners;
    „Widgets aus diesem Menü hineinlegen …“ verschiebt vorhandene Widgets hinein (Anordnung bleibt), „auflösen“ holt sie
    zurück. Per **Drag & Drop**: ein Widget auf eine Gruppe oder einen Ordner ziehen (das Ziel leuchtet gestrichelt auf) legt
    es hinein – in einer Gruppe an die Stelle, wo man es loslässt, wenn dort frei ist. Im Designer des Inhalts schickt
    **„↩ Zurück ins Menü“** ein Widget wieder hinaus (auf den ersten freien Platz). Gruppe und Ordner lassen sich ineinander umwandeln (Darstellung)
- **Favoriten** (Gestaltung → Favoriten): ein eigenes Menü mit Schaltern, Tastern, Reglern und Messwerten, das in der
  Ansicht immer oben links unter den Schnellschaltern steht (im Editor unten links) und sich einklappen lässt
- **Labels filtern**: „🏷 Labels“ neben den Stockwerken blendet Labels nach Kategorie aus (Kategorie am Label frei
  vergeben, z. B. Heizung, Strom), außerdem Raumbeschriftungen und die PV-Leistung; gilt pro Gerät
- **Labels hinter Wänden** werden ausgeblendet: verdecken Mauern, Decken oder das Dach (auch anderer Stockwerke)
  ein Label, verschwindet es; Labels liegen immer unter Favoriten, Energie-Karte und Menüs
- Tür- und Fensterkontakte: Fenster öffnen sich bzw. kippen sichtbar (inkl. Drehgriff-Sensoren 0/1/2), Türen schwingen auf
- Raumtemperatur und Luftfeuchte am Raum-Label, Heatmap-Ansicht
- **Raumsensoren** (Raum anklicken → „Raumklima & Luft“ und „Melder“):
  - **Temperatur** und **Luftfeuchte** mit Ampel: grün im **Wohlfühlbereich** des Raums, gelb knapp daneben (2 °C kälter /
    3 °C wärmer, ±10 %), rot darüber hinaus. Der Wohlfühlbereich wird automatisch nach dem Raumnamen gewählt
    (Wohnraum/Büro 19–23 °C, Schlafzimmer 16–19 °C, Kinderzimmer 20–22 °C, Bad 21–24 °C, Küche 18–22 °C, Flur 17–21 °C,
    Keller/Hauswirtschaft 14–20 °C, Garage/Werkstatt 5–18 °C; Luftfeuchte 40–60 %, im Bad 40–70 %) und lässt sich pro Raum
    unter „Raumklima & Luft“ ändern – Raumtyp wählen oder eigene Werte eintragen
  - **CO₂** (ppm) und **Feinstaub PM2.5** (µg/m³) am Raum-Label mit Ampel – CO₂ grün unter 1000 ppm, gelb bis 2000, rot
    darüber (Umweltbundesamt); PM2.5 grün bis 15 µg/m³ (WHO), gelb bis 35, rot darüber
  - **Bewegungsmelder**: der Boden des Raums leuchtet blau, das Label zeigt 🚶
  - **Rauchmelder**: bei Alarm blinkt der Raum rot, das Label meldet „🔥 Rauchalarm“
  - Werte am Raum-Label **untereinander** (Standard) oder **nebeneinander** (eine Zeile) – umschaltbar im Menü „🏷 Labels“ (pro Gerät)
- **Menü am Raum-Label**: pro Raum ein eigenes Menü (Schalter, Taster, Messwerte, Regler, Thermostat, Texte, Kamerabilder) gestalten –
  in der Ansicht öffnet es sich beim Antippen des Raum-Labels (erkennbar am ☰)
- Rollläden an Fenstern (Panzer fährt entsprechend der Position herunter)
- **✨ Vorschläge**: erkennt mit dem ioBroker type-detector die Geräte in den ioBroker-Räumen (`enum.rooms`) und schlägt vor,
  was damit im 3D-Haus passieren soll – Fensterkontakte, Türkontakte und Rollläden an passende Fenster/Türen binden,
  Temperatur/Luftfeuchte, Bewegungs- und Rauchmelder am Raum anzeigen, Lichter mit vorhandenen Lampen verbinden (Zuordnung über den Namen,
  z. B. „Stehlampe“ ↔ Stehlampe, „Deckenlicht“ ↔ Deckenleuchte) oder neue Leuchten platzieren.
  Auch **Hue- und andere Farb-Lichter** (Hue-Adapter, RGB, Farbtemperatur, CIE): Helligkeit, Ein/Aus und Farbe werden
  automatisch verknüpft, die 3D-Lampe leuchtet in der echten Farbe.
  Räume werden über die verknüpfte Raum-ID oder den Namen zugeordnet, übrige können im Dialog zugewiesen werden.
  Alles mit einem Schritt rückgängig zu machen.
- Projekt und Modelle im ioBroker-Dateisystem (`vis-3d.0/main/`)

**Möbel selbst bauen** (Bibliothek → „Möbel selbst bauen“)
- Einfacher CAD-Editor nach dem Baukastenprinzip: Quader, Platte, Brett, Kantholz, Zylinder, Rundstab, Kugel, Kegel, Keil, Halbzylinder
- Jede Form ist **Körper** oder **Bohrung**; beim **Gruppieren** werden Körper vereint und Bohrungen herausgeschnitten
  (z. B. Kabeldurchlass in einer Tischplatte); Gruppen sind ein Objekt (keine Baumstruktur) und lassen sich wieder lösen
- **Mehrfachauswahl und Gruppen wie ein Objekt**: Breite, Höhe, Tiefe, Position, Drehung, Farbe und Körper/Bohrung
  beziehen sich auf den gemeinsamen Umriss; die Box mit Griffen umfasst alle ausgewählten Teile; eine Gruppe lässt sich
  direkt umfärben (ohne sie zu lösen)
- Maße, Position und Drehung in cm/° oder direkt mit dem Gizmo (Raster 1 cm, 15°-Schritte), Farbe und Bezeichnung pro Teil
- Speichern legt das Möbel in die Bibliothek; es bleibt bearbeitbar (✎ auf der Kachel), platzierte Exemplare aktualisieren sich
- Tasten: T/R/S Verschieben/Drehen/Größe, H Körper↔Bohrung, Strg+G / Strg+Umschalt+G gruppieren/lösen, Strg+D, Strg+A, Entf, Strg+Z/Y

**Wände aus der Grundriss-Vorlage erkennen**
- „🧱 Wände erkennen“ unter Grundriss-Vorlage (nach dem Kalibrieren des Maßstabs): sucht gerade Wände – schraffiert,
  schwarz gefüllt oder als Doppellinie – samt Fenstern und Türen im Bild, direkt im Browser
- Ergebnis als Vorschlag über der Vorlage: Klick schließt eine Wand aus, „Übernehmen“ legt sie als Wände mit Fenstern und
  Türen an (ein Schritt, rückgängig machbar); Wandstärken werden auf übliche Maße gerundet
- Innenwände, die an einer Türöffnung enden, werden bis zur nächsten Wand verlängert und bekommen dort eine Tür,
  damit sich die Räume schließen
- Grenzen: nur waagerechte/senkrechte Wände; Text, Maßketten und Möbel werden weitgehend ignoriert, einzelne
  Fehlerkennungen (Treppen, Schächte) lassen sich in der Vorschau abwählen

**Türen, Fenster, Bibliothek, Oberfläche**
- Fenster einfach oder als **Doppelfenster** (zwei Flügel, Mittelpfosten; gekippt kippt der zweite Flügel),
  Türen ein- oder **zweiflügelig**
- **Öffnungsrichtung**: Anschlag (Scharnier links/rechts) und Aufschlagseite umschaltbar – der Bogen im Grundriss
  zeigt sie, in 3D gehen Türen und Fenster bei „offen“ entsprechend auf
- Bibliothek mit rund 75 Objekten: Zimmerpflanzen, Garten (Bäume, Hecken, Sträucher, Beete, Gartenmöbel, Grill,
  Feuerstelle), Möbel, Bad & Haushaltsgeräte, Leuchten innen und außen (Pendel-, Kronleuchter, Deckenspots 1-/2-/3-flammig, Einbauspot, Einbaustrahler,
  LED-Leiste, Poller, Gartenstrahler, Lichterkette …) – alle Farben pro Material änderbar
- **Treppen** zwischen Stockwerken: gerade, viertelgewendelt (L, links/rechts), halbgewendelt (U) oder Wendeltreppe;
  Höhe, Steigungen, Laufbreite, Auftritt und Geländer einstellbar (mit Steigungs-/Schrittmaß-Anzeige); im Stockwerk
  darüber entsteht automatisch die Deckenöffnung (im Grundriss als „Luftraum“ gestrichelt)
- **Dachbodentreppe** (Bodentreppe mit Luke) vom obersten Stockwerk in den Dachboden
- Objekte **proportional** vergrößern/verkleinern (Seitenverhältnis gesperrt, Größe in %, ±25/50 %-Knöpfe)
- **2D | 3D**: die Trennlinie zwischen Grundriss und 3D-Ansicht lässt sich verschieben (Doppelklick = halb und halb;
  auf schmalen Bildschirmen untereinander, Linie nach oben/unten ziehen); die Aufteilung merkt sich der Browser
- Seitenleisten links und rechts in der Breite **verstellbar** (Rand ziehen, Doppelklick = Standard) und
  **einklappbar** (« bzw. », zurück über den Reiter am Rand); Breite und Zustand merkt sich der Browser
- **Touch**: auf Handy und Tablet (hochkant) öffnen sich die Seitenleisten über eine Reiterleiste unten als Blatt;
  Objekte aus der Bibliothek mit dem Finger platzieren (auflegen = Vorschau, ziehen, loslassen = platzieren; „Drehen“
  und „Fertig“ als Knöpfe), im Grundriss mit zwei Fingern zoomen und verschieben, lange drücken = zur Auswahl hinzufügen
- **Klickfläche** um Objekte einstellbar (Genau / Normal / Groß / Sehr groß), damit kleine Objekte im Grundriss und
  in 3D leicht zu treffen sind; Türen, Fenster und Wände haben im Grundriss Vorrang
- Objekte mit **+ / −** um 10 % vergrößern/verkleinern (proportional), mit **M** oder „⇋ Spiegeln“ spiegeln
- **Mehrfachauswahl**: Umschalt/Strg+Klick im Grundriss und in 3D; markierte Objekte gemeinsam verschieben (2D ziehen,
  3D-Pfeile oder frei ziehen), drehen, spiegeln, löschen und **gemeinsam einfärben** (ganzes Objekt oder gemeinsame
  Materialien wie „Holz“)
- Objekte **ausblenden** (H) – oben erscheint „N ausgeblendet · Alle einblenden“
- **Transformationsbox** (wie in StackCAD) am markierten Objekt in 3D: weiße Eckwürfel = Breite und Tiefe, schwarze
  Kantenwürfel = eine Richtung, weißer Würfel oben = Höhe, schwarzer Pfeil = anheben; die gegenüberliegende Seite
  bleibt stehen, Größen rasten ein, „Proportional“ ändert alle Richtungen gleichmäßig, das Maß wird beim Ziehen angezeigt
- Bewegungs-Modi in 3D wie in StackCAD: Box (Standard), Pfeile, Drehen, **Frei ziehen** (G) – den aktiven Modus nochmals
  anklicken schaltet zurück zur Box
- **Möbel-Editor im StackCAD-Stil**: Modi „Pos / Rot / Frei / Prop.“, Transformationsbox am markierten Teil,
  linke Maustaste markiert (Auswahlrahmen durch Ziehen auf leerer Fläche), rechte dreht die Ansicht, mittlere verschiebt;
  Teileliste mit Ein-/Ausblenden, „Auf Boden absetzen“ (D)
- Möbel-Editor: Teile und Gruppen **spiegeln** (links/rechts mit M, vorne/hinten mit Umschalt+M)
- **Objekte per KI erzeugen** (Bibliothek → „✨ Mit KI erzeugen …“ oder „✨ KI“ im Möbel-Editor): Beschreibung
  (optional mit bis zu 4 Fotos oder Skizzen desselben Objekts, z. B. von vorn, von der Seite und eine Skizze mit Maßen) → ChatGPT (OpenAI) oder Gemini (Google) baut das Objekt aus Grundkörpern, Bohrungen
  und Gruppen; danach ganz normal im Möbel-Editor weiterbearbeiten oder per KI ändern lassen („Beine länger, Platte
  weiß“). Eigener API-Schlüssel nötig – er wird nur im Browser gespeichert, nicht im Projekt; Modell frei wählbar
- Modell-Import auch als **ZIP** (z. B. OBJ mit MTL und Texturen in Unterordnern)
- **Dark Mode**: Automatisch (wie das System), Hell oder Dunkel – Umschalter oben rechts

**Gestaltung**
- Himmel: **Tageszeit (live)** – Sonnenstand aus Uhrzeit und Standort (ioBroker-Systemeinstellungen), Licht und Himmel
  wechseln von Tag über Dämmerung zu Nacht; einstellbare **Grundbeleuchtung nachts**, damit das Haus nicht im Dunkeln
  verschwindet (Schnee, Flocken und Wolken passen sich dem Licht an); Nordrichtung des Grundrisses einstellbar – oder fest: einfarbig, Tag, Abendrot, Nacht
- **Wetter (live)** aus dem Adapter [daswetter](https://github.com/rg-engineering/ioBroker.daswetter): Wolken dimmen die Sonne,
  bei bedecktem Himmel wird er grau; Regen, Schnee (mit Schneedecke), Nebel und Gewitter mit Blitzen, Regen und Schnee
  fallen mit Windrichtung und -stärke schräg. Die Datenquelle (`daswetter.0.location_N.ForecastHourly.Current`, sonst
  `Hour_1`) wird automatisch gefunden – am genauesten mit der daswetter-Option „Aktuelle Stunde kopieren“.
  Alternativ feste Vorschau: sonnig, wolkig, bedeckt, Regen, Starkregen, Gewitter, Schnee, Nebel
- **Schneedecke**: liegender Schnee auf Grundstück, Gartenbereichen (Terrassen …) und Dächern (steile Dachflächen
  bleiben frei), auch durch die Fenster sichtbar; Deckkraft einstellbar (bei 100 % deckt auch dünner Schnee). Quelle: ein eigener
  Datenpunkt (wahr/falsch oder Schneehöhe in cm, hat Vorrang) und/oder die berechnete Schneehöhe von
  [Open-Meteo](https://open-meteo.com) für den ioBroker-Standort (optional, überträgt die Koordinaten an Open-Meteo)
- Grundstück: Rasen, Kies, Pflaster, Schnee oder einfarbig, in beliebiger Farbe
- Wände: Standardfarbe innen und außen (Fassade) – welche Wandseite außen liegt, wird automatisch erkannt;
  jede Wandseite lässt sich einzeln färben (im Panel nach dem angrenzenden Raum benannt)
- Böden: Parkett, Fliesen, Naturstein, Teppich oder einfarbig – als Standard und pro Raum, in beliebiger Farbe
- Decken: eigene Farbe (Stil → Haus & Grundstück → Decken; Standard fast weiß) – die Unterseite des darüberliegenden
  Stockwerks, zu sehen beim Rundgang
- Objekte: Farbe pro Material des Modells (z. B. Bezug, Kissen und Füße eines Sofas), auch bei importierten Modellen
- Objekte: **Texturen** pro Material (Eigenschaften → Texturen): die Textur eines importierten Modells behalten oder
  entfernen, ein Muster auflegen (Holz, Fliesen, Stein, Teppich, Pflaster, Kies, Rasen, Dachziegel – in der Farbe des
  Materials) oder ein eigenes Bild hochladen (wird auf max. 1024 px verkleinert und im Projekt gespeichert, auch für andere
  Objekte wiederverwendbar); Kachelung und Drehung einstellbar, „Gleichmäßig auflegen“ legt die Textur unabhängig von der
  Abwicklung des Modells auf jeder Seite gleich groß auf (Modelle ohne Abwicklung bekommen das automatisch)

**3D-Ansicht**
- **Rundgang** (🚶 rechts bei den Stockwerken): wie in einem Videospiel in Augenhöhe ums Haus und hindurch laufen.
  W A S D / Pfeiltasten gehen, Umschalt rennt, Leertaste springt, Ziehen mit Maus oder Finger schaut sich um, Esc beendet;
  auf Touch-Geräten mit zwei Joysticks: links gehen (ganz außen: rennen), rechts umsehen. Wände, Fenster und Möbel
  halten auf; Türen öffnen sich beim Herankommen von selbst und schließen sich dahinter wieder, Fenster öffnen sich,
  wenn man direkt davor steht (die Anzeige echter Fensterkontakte bleibt davon unberührt);
  Treppen, Stufen und Terrassen werden hinauf- und hinuntergegangen (auch in den Keller)
  - Die Raum-Labels des Stockwerks, in dem man gerade läuft, schweben auf Brusthöhe im Raum (Wände verdecken sie,
    durch Türen sieht man sie). Der Raum, in dem man steht, erscheint oben in der Mitte (auf schmalen Bildschirmen
    über den Joysticks) mit seinen Werten; antippen öffnet sein Menü
- Die Leiste oben rechts (Stockwerke, Explosion, Rundgang, Heatmap, Labels) lässt sich über ihren Kopf (▾ zeigt, wo man gerade ist) einklappen; das Gerät merkt sich das
- Ein Stockwerk per Klick ins 3D-Modell wählen geht nur in der Gebäude-/Explosionsansicht; ist ein Stockwerk gewählt, wechseln Klicks auf andere Stockwerke, Dächer oder den Garten es nicht mehr (zurück über Gebäude/Home)
- Gesamtes Gebäude → Stockwerk → Raum: Kamera fliegt jeweils weich auf das Ziel, obere Stockwerke fliegen samt Dach
  nach oben weg (und zurück, wenn man sie wieder wählt);
  Stockwerke und Räume nahezu von oben, gerade ausgerichtet und formatfüllend ins Display eingepasst
- Explosionsansicht (Stockwerke so weit auseinandergezogen, dass jedes Stockwerk ganz einsehbar ist; das Dach hebt
  im selben Abstand wie die Stockwerke ab und klappt auseinander)
- **Lampen bleiben in ihrem Raum**: Licht von Leuchten im Haus scheint nicht durch Decken ins nächste Geschoss,
  nicht durch Innenwände in den Nachbarraum und nicht durch die Außenwände auf Fassade, Rasen oder Terrasse;
  Gartenleuchten scheinen nicht ins Haus
  (Grundlage sind die geschlossenen Räume eines Geschosses)
- **Sonne und Mond** am Himmel: bei „Tageszeit (live)“ an ihrer echten Position, der Mond in der aktuellen **Mondphase**
  (Sichel, Halbmond, Vollmond – auch bei Tag/Abendrot/Nacht); Wolken und Nebel verdecken sie, nachts kommt das Licht vom Mond
- **Energiefluss** (Gestaltung → Energiefluss): beliebig viele Leistungs-Datenpunkte – PV-Anlagen, Netzzähler, Speicher
  (mit Ladestand), Hausverbrauch und Verbraucher (Wallbox, Wärmepumpe …), jeweils mit eigenem Namen, Symbol und
  „Vorzeichen umkehren“. Mehrere einer Art (z. B. zwei PV-Anlagen oder zwei Zähler) werden addiert und als eigene Knoten
  gezeigt, Verbraucher hängen am Haus. Als animierte Karte in der 3D-Ansicht (über die Kopfzeile ein-/ausklappbar) und im
  Energie-Widget; fehlender Hausverbrauch oder fehlendes Netz wird aus den anderen Werten berechnet. Bestehende Einstellungen
  werden übernommen. Eine Leitung zeigt Stromfluss ab einer einstellbaren Leistung („Fluss anzeigen ab“, Standard 15 W)
- **Zählerstände & Auswertung** (Gestaltung → Zählerstände): beliebig viele Zähler mit eigenem Namen, eigener Farbe (kWh oder Wh),
  als PV-Erzeugung, Netzbezug, Einspeisung oder sonstiger Zähler (Wärmepumpe, Wallbox …). Das Energie-Widget zeigt die
  Energie von heute; der **Verbrauch** wird aus PV + Bezug − Einspeisung berechnet. „📊 Auswertung“ öffnet Balkendiagramme
  je Stunde (Tag), Tag (Woche, Monat) oder Monat (Jahr) mit Blättern in die Vergangenheit, Summen je Zähler, Tooltip und
  Tabellenansicht; Zähler lassen sich zum Vergleichen ein- und ausblenden. Farben: Standardpalette (farbenblind-tauglich,
  passt sich dem Dunkelmodus an) oder je Zähler und für den Verbrauch frei wählbar. Die Vergangenheit kommt aus dem
  **History-Adapter** (Standard-Instanz aus den ioBroker-Systemeinstellungen oder frei wählbar, z. B. `history.0`,
  `influxdb.0`, `sql.0`) – dort für jeden Zählerstand die Aufzeichnung aktivieren
- **🩺 Systemstatus** (Gestaltung → Systemstatus): erkennt technische Probleme im Smarthome automatisch – gestoppte
  Adapter (`system.adapter.X.alive`) und Adapter ohne Verbindung (`X.info.connection`), nicht erreichbare Geräte
  (`indicator.unreach`, `indicator.maintenance.unreach`, `UNREACH`, `indicator.reachable`/`indicator.connected` = false;
  Homematic `STICKY_UNREACH` zählt nicht, es bleibt bis zum Quittieren gesetzt),
  schwache Batterien (`indicator.lowbat`, `LOWBAT` oder `value.battery` unter einer einstellbaren Schwelle, Standard 20 %)
  und Saugroboter, die einen Fehler melden – über den Status und den eigenen Fehler-Datenpunkt (Dreame: `status.error`,
  z. B. „Frischwassertank leer“, auch wenn der Status nur „Standby“ sagt). Ist der **Device-Watcher**-Adapter installiert, werden dessen Listen
  (`offlineList`, `lowBatteryList`) verwendet.
  Anzeige: Chip oben rechts („✓ System ok“ / „⚠ 3 Probleme“) mit gruppierter Liste (Gerät, Raum, seit wann, auslösender Datenpunkt), ⚠ an
  betroffenen Objekten und Raum-Labels in 3D sowie das Menüelement **Systemstatus** für Favoriten und Menüs.
  Welche Arten gemeldet werden (Adapter, Geräte offline, Batterie, Gerätefehler), ist einzeln wählbar – z. B. nur Batterien.
  Pro Art lässt sich einstellen, wie lange ein Problem bestehen muss, bevor es gemeldet wird (Standard 2 Minuten, 0 = sofort).
  Die Gruppen im Fehlerfenster lassen sich einklappen (merkt sich das Gerät).
  Meldungen lassen sich im Fehlerfenster **quittieren** (einzeln oder „Alle quittieren“): sie bleiben ausgegraut in der Liste,
  zählen aber nicht mehr für Chip, Kachel und ⚠ in 3D. Tritt der Fehler neu auf, ist er wieder offen. Die Quittierungen
  liegen in der ioBroker-Dateiablage (`vis-3d.0/health-ack.json`) und gelten so für alle Bildschirme; ein Filter
  zeigt alle, nur offene oder nur quittierte Meldungen. **🚫 Für immer ausblenden** (Taste unter „Quittieren“, auch im
  Systemplan; mit Rückfrage): die Meldung erscheint auf keinem Gerät mehr, auch wenn der Fehler neu auftritt – sie kommt
  in die Ausblende-Liste des Projekts (mit Titel, damit sie lesbar bleibt). Der Filter **„Ausgeblendet“** listet sie mit
  „↺ Wieder anzeigen“; im Editor stehen sie unter Gestaltung → Systemstatus.
  - **🗺 Systemplan** (Reiter im Fehlerfenster, das dann auf volle Größe geht): eine selbst gestaltete, schematische
    Darstellung des Systems auf **mehreren Seiten**. Knoten: **Host / Gateway** (Status aus einem Datenpunkt, z. B.
    ping-Adapter, oder die Verbindung zu ioBroker), **Adapter-Instanz** (eine Instanz oder „Alle Adapter“ als
    Gesamtstatus, z. B. „12/13 laufen“), einzelnes **Gerät** (aus der Liste der überwachten Geräte und/oder mit einem beliebigen Status-Datenpunkt wie beim
    Host – „online“, „connected“, Zahlen und ja/nein werden erkannt, umkehrbar; eine Störung dieses Datenpunkts – wie beim Host –
    steht auch in der Fehlerliste und an der Systemstatus-Kachel, außer „nicht melden“ ist gesetzt), **Gerätegruppe** (alle Geräte eines ID-Bereichs, z. B.
    `zigbee.0`: „42 Geräte · 2 offline“), jedes normale **Widget** aus dem Menü-Designer (dargestellt wie im Menü in der Größe des Knotens – ein großer Knoten
    zeigt z. B. das Thermostat mit Ring oder die volle Unraid-/Systemstatus-Kachel; beim Wechsel der Art bekommt der Knoten
    deren übliche Größe) und **Beschriftungen**.
    Ein **Unraid-Widget** steht im Plan für seinen Server: Probleme seiner Instanz (Array, Platten, Paritätsprüfung,
    Unraid-Warnungen, Verbindung, Adapter) gehören zu diesem Knoten – auch bei „Nur melden, was der Plan abdeckt“, und mit
    „Im Systemstatus melden“/„Benachrichtigen“ wie andere Knoten. Gelber Ring bei Platten-Problemen, Parität oder
    Warnungen; roter Ring, wenn der Server weg ist (nicht erreichbar, Adapter aus, Array gestoppt) – dann wird grau, was
    an ihm hängt.
    Linienführung: automatisch (Knoten eingerückt unter oder rechts neben dem Ausgangsknoten hängen wie ein Baum an
    einem gemeinsamen Strang und werden von der Seite angefahren), abgewinkelt oder gerade; Anschluss am Start und
    am Ziel wählbar (oben, unten, links, rechts); den Knick am runden Griff verschieben – beim Baum zieht der ganze
    gemeinsame Strang mit.
    Verbindungslinien zeigen die Abhängigkeit (Pfeil vom Gateway zum Gerät): normal grau, rot gestrichelt zu einem
    gestörten Knoten; fällt ein Knoten aus, wird alles dahinter grau dargestellt („über CCU“), damit die Ursache auffällt.
    Ein Tipp auf einen Knoten zeigt seine Meldungen zum Quittieren. **✨ Vorschlag** baut eine Seite aus ioBroker, „Alle
    Adapter“ und darunter je Adapter-Art (Smarthome & Funk, Licht, Klima & Wetter, Energie, Multimedia, Haushalt & Garten,
    Netzwerk & Dienste, Sicherheit; höchstens 6 Spalten, lange Spalten werden geteilt) die Adapter mit Geräten samt
    Gerätegruppe. Linien laufen rechtwinklig (Verteiler unter ioBroker, Strang links an jeder Spalte), damit keine eine
    Kachel kreuzt. Bearbeitet wird **direkt in der Ansicht** (✎ Bearbeiten:
    ziehen, Größe an der Ecke, Verbindung über den Punkt rechts ziehen, Seiten anlegen/umbenennen/löschen). Der Plan liegt
    in der ioBroker-Dateiablage (`vis-3d.0/system-plan.json`), unabhängig vom Projekt, und gilt für alle Bildschirme.
    Ändern zwei Bildschirme den Plan, werden die Änderungen beim Speichern **zusammengeführt** – ein Gerät mit einem
    älteren Stand überschreibt keine Seite, die ein anderes inzwischen angelegt hat. **Frühere Stände** (✎ Bearbeiten →
    „🕘 Frühere Stände …“): alle paar Stunden und immer, bevor eine Seite verschwindet, wird der Plan gesichert
    (`vis-3d.0/system-plan-history.json`, die letzten 30); ein früherer Stand lässt sich zurückholen, der jetzige wird
    vorher ebenfalls gesichert. Der **Projekt-Export** enthält den Systemplan, beim Öffnen der Datei fragt vis-3d, ob er
    zurückgespielt werden soll. **„📂 Aus Datei …“** übernimmt einen Plan aus einer `system-plan.json` (z. B. aus einem
    ioBroker-/BackItUp-Backup) oder einem vis-3d-Export. Kann der Plan gerade nicht gelesen werden (Adapter startet neu,
    Verbindung hakt), zeigt vis-3d das an und versucht es erneut – nie „noch kein Plan“, und es wird nichts geschrieben,
    solange der gespeicherte Stand nicht gelesen werden kann
  - **Links an Knoten**: jeder Knoten (auch Widgets und Beschriftungen) kann einen **Link** bekommen, z. B. das
    Webinterface eines Geräts („192.168.1.20“ wird zu http://…; geöffnet werden nur http/https-Adressen). In der Ansicht
    öffnet 🔗 am Knoten bzw. „🔗 … öffnen“ in der Seitenleiste ihn in einem neuen Tab. Bei Adapter-Knoten trägt
    „⚙️ Admin-Seite der Instanz eintragen“ die Einstellungsseite im ioBroker-Admin ein (Port 8081 des gleichen Rechners)
  - Probleme, die **zu keinem Knoten** des Plans gehören, nennt (solange nicht „Nur melden, was im Systemplan
    eingerichtet ist“ an ist) ein Hinweis über dem Plan; „＋ Als Knoten hinzufügen“
    legt für jedes einen Geräte- bzw. Adapter-Knoten an. „Alle Adapter“ nennt Instanzen, die nicht laufen („aus: …“,
    gelb, solange noch nicht gemeldet) oder keinen Status liefern („ohne Status: …“).
  - **Nur melden, was im Systemplan eingerichtet ist** (Stil → Systemstatus): Liste, Statusknopf, Kachel und ⚠ in 3D
    zeigen dann nur Probleme von Adapter-, Geräte- und Gruppen-Knoten des Plans (alle Seiten). Jeder dieser Knoten hat
    den Haken **„Im Systemstatus melden“**; ohne Haken (🔕) zeigt nur der Plan selbst die Störung. Probleme außerhalb des
    Plans werden dann bewusst ohne Hinweis weggelassen; die Kachel zeigt ohne offene Meldungen nur „✓ System ok“.
  Einzelne Meldungen lassen sich ausblenden, die ganze Funktion abschalten
- Raumbeschriftungen, Fenster und Türen
- Viewer-Modus ohne Editor (`index.html`) und Editor (`index.html?edit=1`); in der Ansicht lassen sich **Tageszeit
  und Wetter** direkt umschalten (nur für diesen Bildschirm); die Ansicht startet mit dem ganzen Gebäude
  und klappt dann in die Explosionsansicht auf
- **🔔 Benachrichtigungen** aus eigenen Skripten (siehe unten): Glocke oben in der Ansicht und auf der Startseite mit
  Zahl der ungelesenen Nachrichten, Verlauf der letzten Nachrichten (Länge einstellbar), Fotos (antippen = groß) und Videos
  (spielen stumm in Endlosschleife, Ton über die Steuerleiste); auf dem Smartphone fast bildschirmfüllend; ein Tipp auf eine
  Push-Benachrichtigung öffnet vis-3d direkt mit der Liste (auch wenn die App schon im Hintergrund läuft, Android sie
  schlafen gelegt hat, vis-3d zusätzlich in einem Browser-Tab offen ist oder erst die Anmeldung des eigenen Webservers
  kommt; eine Schnellaktion gilt dabei nur innerhalb ihrer `validFor`-Zeit),
  neue Nachrichten werden kurz eingeblendet

## Eigener Webserver mit Anmeldung (für den Zugriff von außen)

vis-3d ist standardmäßig über den Web-Adapter unter `/vis-3d/` erreichbar. Zusätzlich oder stattdessen kann die vis-3d-Instanz
die App auf einem **eigenen Port mit eigener Anmeldung** ausliefern – gedacht, um vis-3d über einen Reverse-Proxy (nginx, Caddy, Traefik,
Nginx Proxy Manager …) nach außen freizugeben, ohne den Login des Proxys oder den Web-Adapter zu öffnen.

Einstellungen der Instanz (Admin → Instanzen → vis-3d → ⚙):

- **vis-3d ausliefern über**: **Web-Adapter** (Standard, nur `/vis-3d/`), **Nur eigenen Webserver** oder **Beide**.
  Bei „Nur eigenen Webserver“ entfernt die Instanz die App aus dem Web-Adapter (`/vis-3d/` ist dann leer) – aber erst, wenn
  der eigene Server läuft; fehlt z. B. das Passwort, bleibt vis-3d über den Web-Adapter erreichbar. Zurück auf
  „Web-Adapter“ oder „Beide“ legt die Dateien wieder an. Projekt, Modelle und Medien (`vis-3d.0`) bleiben immer unberührt.
- **Port** (Standard 8099) und **IP-Adresse** des eigenen Webservers
- **HTTPS** mit einem ioBroker-Zertifikat (nicht nötig, wenn der Proxy HTTPS macht)
- **Anmeldung verlangen** mit **Benutzer** und **Passwort** (mindestens 8 Zeichen, verschlüsselt gespeichert)
- **Anmeldung gültig (Tage)**: so lange bleibt ein Gerät angemeldet – gezählt ab seiner letzten Nutzung
- **ioBroker-Benutzer**: mit dessen Rechten die App Datenpunkte liest und schaltet
- **Hinter einem Reverse-Proxy**: Client-Adresse (für die Sperre nach Fehlversuchen und das Log), HTTPS (für das
  `Secure`-Cookie) und Host (für die Prüfung der Live-Verbindung) aus `X-Forwarded-For/-Proto/-Host` – jeweils der letzte
  Eintrag, also der vom eigenen Proxy angehängte; so passt es für Proxys, die ersetzen (nginx mit `$remote_addr`), wie für
  solche, die anhängen (Nginx Proxy Manager, Traefik, Caddy). Nur einschalten, wenn der Port ausschließlich über den Proxy
  erreichbar ist (z. B. IP-Adresse `127.0.0.1`, wenn der Proxy auf demselben Rechner läuft, oder per Firewall) – sonst
  könnte jemand die Kopfzeilen selbst schicken

Sicherheit: Alles außer Anmeldeseite, Icons und Manifest verlangt eine Anmeldung – auch die Live-Verbindung zu ioBroker,
die zusätzlich nur von Seiten dieses Servers angenommen wird. Das Sitzungs-Cookie ist `HttpOnly` und `SameSite=Lax`, über
HTTPS `Secure`; im Server liegt nur ein Hash. Fremde Seiten dürfen vis-3d nicht in einen Rahmen einbetten (Schutz vor
Clickjacking: `frame-ancestors 'self'`, die Anmeldeseite gar nicht). Nach 5 falschen Anmeldungen innerhalb von 15 Minuten wartet die Adresse
15 Minuten. **Abmelden** gibt es oben in der Ansicht. Beispiel für nginx:

```nginx
location / {
    proxy_pass http://192.168.1.10:8099;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;        # Live-Verbindung (WebSocket)
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

Push-Benachrichtigungen brauchen HTTPS – über den Proxy mit Zertifikat klappt das von unterwegs.

## Benachrichtigungen aus Skripten

Die vis-3d-Instanz nimmt Nachrichten mit `sendTo` entgegen – aus dem JavaScript-Adapter wie bei Telegram:

```js
sendTo('vis-3d.0', 'notify', 'Die Waschmaschine ist fertig');

sendTo('vis-3d.0', 'notify', {
    title: 'Haustür',
    text: 'Es hat geklingelt',
    level: 'warn',                        // 'info' | 'warn' | 'alarm'
    icon: '🔔',                           // optional, sonst nach level
    image: '/opt/iobroker/snapshot.jpg',  // siehe unten
    url: 'https://…',                     // optional: Link „Öffnen ↗“
});

sendTo('vis-3d.0', 'notify', { title: 'Garten', text: 'Bewegung', video: '/opt/iobroker/clip.mp4' }, res => log(JSON.stringify(res)));
// → { result: 'ok', id: '…' }   bzw. { result: 'ok', id, warnings: ['Bild: Datei nicht gefunden: …'] }

sendTo('vis-3d.0', 'clear');           // alle Nachrichten löschen
```

**Schnellaktionen** – z. B. es klingelt, die Nachricht bietet „Haustür öffnen“ an:

```js
sendTo('vis-3d.0', 'notify', {
    title: 'Haustür', text: 'Es hat geklingelt', image: 'cameras.0.haustuer',
    actions: [{ label: 'Haustür öffnen', icon: '🔓', stateId: 'hm-rpc.0.ABC123.1.OPEN', value: true, confirm: true }],
    validFor: 300,   // Sekunden, so lange gehen die Knöpfe (Standard 30 Minuten, 0 = immer)
});
```

Bis zu drei Knöpfe je Nachricht: in der Liste der Glocke, im kurz eingeblendeten Hinweis und – die ersten zwei – in der
Push-Benachrichtigung (Android, Windows/Mac; iPhone/iPad zeigen bei Web-Push keine Knöpfe). `confirm: true` fragt in vis-3d
einmal nach („Wirklich: Haustür öffnen?“). Ausgeführt wird immer von der vis-3d-Instanz: sie setzt den im Skript angegebenen
Datenpunkt (`value`, Standard `true`) – ein Browser kann nichts anderes schalten –, und jede Aktion geht **einmal**; danach
zeigen alle Geräte „✓ Haustür öffnen · 12:03 · iPhone“. Jede benutzte Aktion steht außerdem als JSON in
`vis-3d.0.notifications.action` (`id`, `action`, `actionId`, `label`, `device`, `ts`) – Aktionen ohne `stateId` (nur `label`
und optional `id`) lassen sich so im eigenen Skript auswerten:

```js
on({ id: 'vis-3d.0.notifications.action', change: 'any' }, obj => {
    const a = JSON.parse(obj.state.val);
    if (a.actionId === 'licht-an') setState('hue.0.flur.on', true);
});
```

Ein Tipp auf einen Knopf in der Push-Benachrichtigung öffnet vis-3d kurz; die App löst die Aktion über ihre Verbindung aus.

**Fotos und Videos** (`image`, `video`) kopiert der Adapter in seinen Dateispeicher (`vis-3d.0/notifications/`), von wo
der Browser sie über den Web-Adapter lädt; fällt eine Nachricht aus dem Verlauf, wird ihre Datei gelöscht. Möglich sind:

- eine **Datei auf dem ioBroker-Server** (`/opt/iobroker/…`) – bei mehreren ioBroker-Rechnern auf dem Rechner der vis-3d-Instanz
- eine **Web-Adresse** (`http://192.168.1.50/snapshot.jpg`) – der Adapter lädt das Bild herunter; so geht auch eine Kamera im
  Heimnetz, die das Handy unterwegs nicht erreicht, und der Verlauf zeigt das Bild vom Zeitpunkt der Nachricht
- ein **Buffer** oder `data:…;base64,…` (für große Videos besser eine Datei)
- eine Kamera des **cameras-Adapters**: `image: 'cameras.0.haustuer'`

Bis 50 MB je Datei. Klappt ein Bild nicht, kommt die Nachricht trotzdem (mit Warnung im Log und in der Antwort).

**Blockly, Node-RED & Co.** schreiben Text oder JSON (`{"title":"…","text":"…","image":"…"}`) in den Datenpunkt
`vis-3d.0.notifications.send`; `vis-3d.0.notifications.clear` löscht alles. Die Nachrichten stehen als JSON-Liste in
`vis-3d.0.notifications.list` (höchstens 100). Welche Nachrichten ein Gerät schon gesehen hat, merkt sich jedes Gerät
selbst; **Leeren** in der Liste löscht den Verlauf für alle.

**Systemstatus als Benachrichtigung:** Die vis-3d-Instanz überwacht den Systemstatus selbst – mit denselben Regeln wie die
Anzeige (Arten, Wartezeiten, ausgeblendete und quittierte Probleme, Systemplan) – und schickt neue Probleme (Adapter gestoppt,
Gerät offline, Batterie schwach, Gerätefehler) als Benachrichtigung, **auch wenn kein Bildschirm offen ist**. Jedes Auftreten
kommt einmal; Probleme, die schon vor dem ersten Start der Instanz bestanden, werden nicht nachgeschickt. Gestaltung → Systemstatus: „Neue Probleme als
Benachrichtigung“ (Standard an) und „Auch melden, wenn ein Problem behoben ist“ (Standard aus). Für ein einzelnes Gerät, einen
Adapter, eine Gerätegruppe oder einen Host: im **Systemplan** den Knoten wählen und **„Benachrichtigen“** ausschalten.
Einstellungen und Systemplan liest die Instanz jede Minute neu ein, neue Geräte/Datenpunkte spätestens nach 30 Minuten
(oder sofort nach einem Neustart der Instanz).

**📱 Push aufs Handy (auch bei geschlossener App):** im Glocken-Menü unter **„Push auf diesem Gerät“** einschalten – der
Browser fragt dann nach der Erlaubnis. Pro Gerät wählbar: alle Nachrichten, nur Warnungen und Alarme oder nur Alarme; **Test**
schickt eine Probe-Nachricht. Alarme bleiben stehen, bis man sie wegwischt; ein Tipp öffnet vis-3d mit der Liste. Die
angemeldeten Geräte stehen unter Gestaltung → Benachrichtigungen (dort auch entfernen). Voraussetzungen:

- vis-3d über **HTTPS** aufrufen (Web-Adapter mit Zertifikat, Reverse-Proxy oder ioBroker.pro) – Browser erlauben Push nur dort
- **iPhone/iPad:** ab iOS 16.4 und nur für die als App installierte vis-3d (Safari → Teilen → „Zum Home-Bildschirm“)
- der ioBroker-Server braucht **Internet**: er schickt über die Push-Dienste von Apple, Google bzw. Mozilla (Web Push mit
  eigenen VAPID-Schlüsseln, die nur im Datenordner der Instanz liegen); Bilder lädt das Handy über die vis-3d-Adresse nach

**Alle Benachrichtigungen abschalten:** im Glocken-Menü der Schalter **An/Aus** (gilt für alle Geräte und alle Absender;
Datenpunkt `vis-3d.0.notifications.enabled`) – solange er aus ist, werden neue Nachrichten verworfen.

Wer in 0.75.0 das globale Hilfsskript (`vis3dNotify`) angelegt hat: Die Instanz übernimmt dessen Nachrichten beim ersten
Start, das Skript kann danach gelöscht werden.

## Leistung (Handy & Tablet)

- Modelle werden beim Laden zu einem Mesh pro Material zusammengefasst (ein Busch aus vielen Blättern ist ein
  Zeichenaufruf statt Dutzender)
- Der Sonnenschatten wird nur neu berechnet, wenn sich etwas Schattenwerfendes oder die Sonne bewegt hat
- Eine feste Zahl echter Lampenlichter wird den nächstgelegenen eingeschalteten Lampen zugeteilt; alle Lampen
  glühen weiter, Ein-/Ausschalten löst kein Neuübersetzen der Shader mehr aus
- **Stillstand**: Die 3D-Ansicht zeichnet nur, wenn sich etwas tut (Bedienung, Kamerafahrt, neue Werte, Animationen);
  bei Regen, Schnee, Wolken und Gewitter läuft sie durchgehend – schont Akku und Wandtablets
- **Komprimierte Modelle**: importierte 3D-Modelle werden gzip-komprimiert gespeichert (etwa ein Fünftel der Größe,
  schnelleres Laden über die ioBroker-Verbindung); ältere werden beim ersten Laden im Editor umgestellt. Der Export
  ist ebenfalls komprimiert (`.vis3d.json.gz`), „Öffnen“ liest beide Formate
- **Modelle offline im Gerät**: importierte 3D-Modelle werden nach dem ersten Laden im Browser gespeichert
  (IndexedDB). Beim Start fragt die App ioBroker nur nach der Liste der Modelldateien (Änderungszeit und Größe) und
  lädt nur neue oder geänderte Modelle herunter; gelöschte werden auch lokal entfernt. Die App selbst liegt per
  Service Worker im Gerät und wird nur bei einer neuen Version neu geladen
- **Grafikqualität** pro Gerät (Bearbeiten → Stockwerke → Bedienung): Automatisch wählt auf Touch-Geräten „Sparsam“
  (Auflösung bis 1,5×, kleinere Schattenkarte, 6 statt 12 Lampenlichter, weniger Regen/Schnee)

## Als Web-App

vis-3d lässt sich wie eine App installieren (eigenes Symbol, Vollbild ohne Browserleiste, schneller Start):

- In der Ansicht oben links auf **„📱 App“** tippen: installiert direkt, wo der Browser es anbietet, und erklärt sonst
  den Weg für das jeweilige Gerät
- **Android / Chrome / Edge**: „📱 Als App installieren“ (oder im Browsermenü „App installieren“)
- **iPhone / iPad (Safari)**: Teilen → „Zum Home-Bildschirm“
- **Windows / macOS (Chrome, Edge)**: Installieren-Symbol in der Adressleiste

Chrome und Edge installieren Web-Apps nur von **HTTPS**-Adressen (oder `localhost`). Läuft der ioBroker-web-Adapter
über HTTP, gibt es zwei Wege: das Zertifikat einrichten (z. B. ACME-Adapter/Let’s Encrypt oder Reverse-Proxy; ein selbst
signiertes Zertifikat muss auf dem Gerät als vertrauenswürdig installiert sein) – oder auf dem einzelnen Gerät unter
`chrome://flags/#unsafely-treat-insecure-origin-as-secure` die ioBroker-Adresse (z. B. `http://192.168.1.10:8082`)
eintragen und den Browser neu starten. Auf iPhone/iPad klappt „Zum Home-Bildschirm“ auch ohne HTTPS.

**Hinter einem Reverse-Proxy mit Anmeldung (z. B. nginx `auth_basic`)** lädt vis-3d das Manifest mit Anmeldedaten.
Falls die Installation trotzdem nicht angeboten wird, die App-Dateien von der Anmeldung ausnehmen – sie enthalten keine
Daten (Pfad und Ziel an die eigene Konfiguration anpassen):

```nginx
location ~ ^/vis-3d/(manifest\.webmanifest|sw\.js|icons/) {
    auth_basic off;
    proxy_pass http://192.168.1.10:8082;
}
```

## Logo

Das Logo (ein Haus in Explosionsdarstellung) wird von `scripts/logo.py` als SVG erzeugt
(`admin/vis-3d.svg`, `src-www/public/icons/logo*.svg`); die PNG-Symbole der Web-App (icon-192/-512 aus `logo.svg`,
icon-maskable-512 und apple-touch-icon aus `logo-maskable.svg`) sind daraus gerendert; `badge.svg`/`badge-96.png` ist das kleine
weiße Benachrichtigungssymbol für Android (Statusleiste, Always-on-Display) – nur die Form zählt. Breiter Grundriss und wenig Abstand
zwischen den Teilen, damit das Symbol das quadratische Icon auch in kleinen Größen füllt. Beim Build bekommen die
Icon-Adressen in `index.html` und im Manifest einen Fingerabdruck (`?v=…`), damit Geräte nach einer Änderung nicht das
alte Icon aus dem Zwischenspeicher nehmen.

## Entwicklung

```bash
npm install
npm run dev        # Dev-Server, dann http://localhost:5173/?edit=1 (Demo-Daten)
                   # gegen ein echtes ioBroker: http://localhost:5173/?edit=1&host=192.168.1.10:8082
npm test           # Geometrie-Tests (Raumerkennung, Gehrungen, Editier-Operationen)
npm run build      # baut nach www/ (wird vom ioBroker web-Adapter unter /vis-3d/ ausgeliefert)
```

Ohne installierten Adapter (Demo oder `?host=` gegen ein ioBroker ohne vis-3d) wird im Browser gespeichert (`localStorage`, Modelle in der IndexedDB). Als JSON exportiert, enthält die Datei auch die Modelle.

URL-Parameter: `edit` (Editor), `demo` (Demo-Daten erzwingen), `host=IP:Port` (ioBroker web-Adapter auf anderem Rechner), `debug` (Stores in der Browser-Konsole unter `window.__vis3d`).

### Version

Jede Änderung, die ins Release geht, bekommt eine neue Versionsnummer samt Änderungsnotiz (erscheint im ioBroker-Admin):

```bash
npm run bump -- minor "Neue Funktion …" "New feature …"
```

`patch` für Fehlerbehebungen, `minor` für neue Funktionen. Die Version steht auch im Tooltip des Status-Badges im Editor.

### Tastenkürzel

| Taste | Funktion |
|---|---|
| V | Auswählen |
| W | Wand zeichnen |
| D | Tür |
| F | Fenster |
| R / Shift+R | Objekt (oder Platzier-Vorschau) um 90° drehen |
| Strg+D | Objekt duplizieren |
| Esc / Doppelklick / Rechtsklick | Wandzug beenden |
| Shift (gehalten) | Fangen aus |
| Entf | Auswahl löschen |
| Strg+Z / Strg+Y | Rückgängig / Wiederholen |

### Aufbau

```
src-www/src/
  model/      Datenmodell (types), Editier-Operationen (ops), Store mit Undo (store), Beispielhaus
  geometry/   Raumerkennung, Wand-Gehrungen, Mesh-Erzeugung – reine Funktionen, getestet
  editor2d/   SVG-Grundriss-Editor und Fang-Logik
  view3d/     react-three-fiber Szene, Stockwerke, Kameranavigation
  ui/         Panels (Stockwerke, Eigenschaften)
  assets/     eingebaute Modelle, Import (Loader, Normalisierung, GLB-Export, Vorschaubilder), Asset-Speicher (IndexedDB)
  iobroker/   Backend-Schnittstelle, Websocket-Verbindung (socket-client), Demo-Datenpunkte, Live-Werte
  storage/    Persistenz (ioBroker-Dateisystem bzw. Browser)
  server/     Systemstatus für den Adapter-Prozess (gebaut nach lib/status-core.cjs)
main.cjs      Adapter-Prozess: Benachrichtigungen (sendTo), Systemstatus-Überwachung
lib/          notifications.cjs, statusWatcher.cjs und die gebaute status-core.cjs
```

Wände werden parametrisch als Graph gespeichert (Knoten + Wände mit Stärke, Höhe und Öffnungen). Alle Geometrie – Gehrungen, Raumpolygone, 3D-Meshes – wird daraus abgeleitet.

## Roadmap

- [x] Wand-Editor, Raumerkennung, Türen/Fenster, Grundriss-Vorlage
- [x] Stockwerke, 3D-Navigation (Gebäude → Stockwerk → Raum), Explosionsansicht
- [x] Modell-Import (GLB/glTF, OBJ, FBX, STL) mit Bibliothek, Vorschaubildern und Platzieren auf Boden/Wand/Decke
- [ ] Modell-Kompression (Draco/Meshopt) und Textur-Verkleinerung beim Import
- [x] Verhalten an Objekten (Leuchten, Bewegen, Färben, Sichtbarkeit, Klick-Aktion, Label, Menü) mit Datenpunkt-Bindung
- [x] ioBroker-Anbindung: Websocket, Datenpunkt-Browser, Speichern im ioBroker-Dateisystem
- [ ] Anmeldung/Rechte, wenn der web-Adapter Authentifizierung verlangt (ungetestet)
- [ ] Ansicht lädt Projektänderungen aus dem Editor automatisch nach
- [x] Automatische Vorschläge über `enum.rooms` + type-detector
- [x] Hue- und Farb-Lichter in den Vorschlägen
- [x] Lichtverhältnisse nach Tageszeit, Möbel-Editor (CAD)
- [x] Dächer und Dachboden
- [x] Gauben, Dachfenster, Keller, Garten mit Bereichen
- [x] Live-Wetter (daswetter), Dach in der Explosionsansicht
- [x] Schneedecke (Datenpunkt / Open-Meteo)
- [x] Wände aus der Grundriss-Vorlage erkennen
- [x] Sonne, Mond mit Mondphase, PV-Anlage und Energiefluss
- [ ] Dächer für L-/U-förmige Grundrisse (bisher: Rechteck um die Außenwände)
- [ ] Weitere Gerätetypen in den Vorschlägen (Bewegungsmelder, Steckdosen, Medien)
- [x] Musik-Player (squeezeboxrpc) als Menüelement
- [x] Saugroboter-Position live (Dreame, kalibriert über Räume)
- [ ] vis-2-Widget zum Einbetten der 3D-Ansicht

## Lizenz

MIT
