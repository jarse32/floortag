// ===== Anleitung je Modus =====
// Wird beim ersten Mal je Modus automatisch gezeigt (gemerkt im Browser) und ist jederzeit über „?“ erreichbar.
// target: CSS-Selektor, zu dem „Zeigen“ scrollt und den es kurz hervorhebt.

export const GUIDES = {
  sync: {
    label: 'Sync',
    intro: 'Im Modus Sync verknüpfst du die Ereignisse aus dem Saisonmanager mit den Stellen im Video. Daraus entstehen springbare Szenen und YouTube-Kapitel.',
    steps: [
      { title: 'Video freigeben', text: 'Klick auf „YouTube-Video laden“. Erst dann wird das Video von YouTube geladen.', target: '.player-wrap' },
      { title: 'Drittelgrenzen setzen', text: 'Spul zum Anpfiff des 1. Drittels und klick bei „Anpfiff“ auf „Jetzt“. Genauso beim Drittelende. Für die folgenden Drittel schlägt FloorTag Zeiten vor, die du mit „Vorschlag ansehen“ prüfst.', target: '#periods' },
      { title: 'Ereignisse prüfen', text: 'Klick auf ein Tor oder eine Strafe springt zur geschätzten Stelle. Passt sie nicht, spul zur richtigen Stelle und klick auf „Auf aktuelle Videozeit setzen“. Warst du schon vorher an der richtigen Stelle, reicht „Dort setzen“.', target: '#events' },
      { title: 'Feinjustieren', text: 'Mit −1 s / +1 s oder dem Regler rückst du ein Ereignis zurecht. Jedes gesetzte Ereignis verbessert die Schätzung der übrigen.', target: '#events' },
      { title: 'Veröffentlichen', text: 'Unter „Veröffentlichen“ machst du deinen Sync für alle verfügbar, die dieses Spiel öffnen. Den Bearbeitungsschlüssel merkt sich dein Browser. Mit einem Account gehört der Sync dir, und unter „Gehört“ gibst du ihn einem Team: Dann können alle Mitglieder ihn auf jedem Gerät bearbeiten, ganz ohne Schlüssel. Ohne Recht zum Bearbeiten trägst du bei: Was fehlt, geht sofort online, Änderungen an schon Gesetztem werden ein Vorschlag, den die Bearbeitenden übernehmen oder verwerfen.', target: '#publishPanel' },
      { title: 'Kapitel und Link', text: 'Unter „Export“ kopierst du die YouTube-Kapitel für die Videobeschreibung. Auf Wunsch stehen dort auch Strafen und der Beginn jeder Überzahl. Mit „Link teilen“ schickst du Spiel und Szenen an andere.', target: '#chapters' }
    ],
    tips: [
      'Tastatur: K oder Leertaste Play/Pause, J/L ±5 s, H/Ö ±30 s, Komma/Punkt ±1 s, − / + Tempo, Enter setzt das gewählte Ereignis. Alle Kürzel zeigt die Taste „?“ bzw. ⌨ oben rechts.',
      'Spiele mit Tablet-Erfassung (z. B. 1. FBL): Über der Ereignisliste bietet FloorTag die Torszenen aus dem Saisonmanager an. „Alle Tore setzen“ übernimmt sie, danach kurz prüfen. Ohne Kalibrierung liegen sie ungefähr; setzt du ein Tor selbst, passen sich die übrigen Vorschläge an.',
      'Streamlücke? Setz in der Drittelkarte je einen „freien Anker“ vor und nach der Lücke. Ereignisse in der Lücke markierst du als „Nicht im Video“.',
      'Bei einer Strafe steht die Uhr. In der Zeile der Strafe setzt du, wann das Spiel in Über- und Unterzahl weitergeht; dort beginnen Clips und Szenen. Ohne gesetzten Beginn schätzt FloorTag (Einstellung, danach der Durchschnitt der gesetzten).',
      'Spielzeit im Saisonmanager falsch? Setz das Ereignis an die richtige Stelle. Passt sie nicht zur Reihenfolge, bietet FloorTag an, die Spielzeit zu korrigieren (markiert mit *).',
      'Eine einzelne Szene verschicken: Ereignis antippen und „Link zur Szene kopieren“ (auf dem Handy „Szene teilen“). Der Link öffnet das Spiel im Modus Ansehen ab der Szene.',
      'Unter „Übersicht“ siehst du alle Spiele dieses Browsers mit ihrer Stufe und den Spielplan einer Liga.',
      'Dein Stand wird automatisch in diesem Browser gespeichert. Bist du angemeldet, gleicht er sich zusätzlich mit deinen anderen Geräten ab. Für andere schickst du einen Link über „Link teilen“. „Sync speichern“ legt zusätzlich eine Datei an.'
    ]
  },
  analysis: {
    label: 'Analyse',
    intro: 'Im Modus Analyse taggst du zusätzliche Szenen wie Torschüsse, Bullys oder Konter, siehst die Statistik und exportierst Clips für Videoanalyse und Schnitt.',
    steps: [
      { title: 'Zuerst die Drittelgrenzen', text: 'Setz im Modus Sync die Drittelgrenzen. Dann ordnet FloorTag Tags den Dritteln zu und die Statistik stimmt je Drittel.', target: '#periods' },
      { title: 'Taggen', text: 'Wähl bei „Neue Tags für“ das Team und klick beim Schauen auf den passenden Button, z. B. „Torschuss · aufs Tor“. Getaggt wird die aktuelle Videostelle, das Video läuft weiter. Tasten 1–9 gehen auch.', target: '#tagbar' },
      { title: 'Nachtragen', text: 'Nach jedem Tag erscheint darunter die Nachtragsleiste: Spieler per Rückennummer, Ort, Kommentar, ±1 s. Das geht auch später über den Reiter „Tags“. Löschen: ✕ in der Tag-Liste oder Entf beim ausgewählten Tag, danach lässt sich das rückgängig machen.', target: '#tagbar' },
      { title: 'Was die Leiste zeigt', text: 'Oben in der Tag-Leiste wählst du, welche Codes erscheinen: „Nur Schüsse“ (nur die Schuss-Leiste unter dem Video), „Alle“ oder „Eigene Auswahl“ mit den Codes, die du gerade brauchst. Die Tasten 1–9 gehen immer, auch für ausgeblendete Codes. Die Wahl merkt sich dein Browser.', target: '#tagbar' },
      { title: 'Schussort', text: 'Direkt unter dem Video liegt das Spielfeld. Tipp beim Schuss auf die Stelle, von der geschossen wurde: Das legt einen Torschuss an, das Team ergibt sich aus der Hälfte. Ergebnis und Schütze wählst du gleich daneben, oder mit Q aufs Tor, W daneben, E geblockt, R Tor. Greift ein Team im Video anders herum an, klick „Seiten tauschen“. Bei Toren legt „Schussort setzen“ in der Torzeile den Schuss mit dem Torschützen an, „Als Torschüsse anlegen“ in der Leiste gleich für alle Tore; dann setzt du nur noch den Ort. Beschrieben wird ein Tor einmal: „Tor beschreiben“ beim Tor-Schuss führt zur Torbeschreibung, der Export übernimmt sie für den Schuss. Shot Map und Trefferquote nach Distanz und Winkel stehen im Reiter „Statistik“, der Export für ein eigenes xG-Modell unter „Videoanalyse und Schnitt“.', target: '.shotpad' },
      { title: 'Torhüter', text: '„Torhüter raus“ startest und beendest du per Klick. Bei einem Torhüterwechsel setzt du „Torhüter · Wechsel ab hier“. Saves werden dem Torhüter zugeordnet, der gerade im Tor steht.', target: '#tagbar' },
      { title: 'Statistik', text: 'Der Reiter „Statistik“ zeigt Schüsse, Fangquote, Bullys und Überzahl je Drittel. Hak „Schüsse vollständig erfasst“ ab, sobald du alle Schüsse eines Drittels getaggt hast, erst dann erscheint die Fangquote.', target: '[data-tab="stats"]' },
      { title: 'Plus/Minus', text: 'Klick in der Ereignisliste auf ein Tor und tipp unter „Auf dem Feld“ die Spieler an. Schütze und Vorlage sind schon markiert.', target: '#events' },
      { title: 'Tor beschreiben', text: 'Unter der Aufstellung beschreibst du jedes Tor mit den Begriffen des Open Floorball Vocabulary: Entstehung, letzte Vorlage, Schusstechnik und je nach Profil mehr. Basis sind drei Klicks, Erweitert und Detail fragen genauer. Spielstärke und Spielkontext ergänzt FloorTag selbst. Mit „Nächstes offenes Tor“ bzw. Taste G gehst du die Tore der Reihe nach durch, das Video springt jeweils zur Szene. „Tore beschreiben“ in der Übersicht steigt direkt beim ersten offenen Tor ein; der Reiter „Tore“ der Übersicht zeigt alle Tore aus allen deinen Spielen zum Beschreiben am Stück. Sind alle Tore beschrieben, zeigt die Übersicht das Profil, z. B. „Stufe 2 · Tags (Basis)“.', target: '#events' },
      { title: 'Export und Teilen', text: 'Unter „Videoanalyse und Schnitt“ lädst du Sportscode-XML (Nacsport, Spiideo), CSV oder eine Schnittliste für DaVinci Resolve herunter. „Link teilen“ öffnet Spiel und Tags für andere zum Ansehen.', target: '.export.analysis' },
      { title: 'Im Team teilen', text: 'Angemeldet gibst du unter „Im Team teilen“ deinen Stand dieses Spiels für ein Team frei. Die Mitglieder sehen deine Tags und Torbeschreibungen dann auf der Szenen-Seite und auf der Teamseite, immer den aktuellen Stand und nur lesend. Haken raus nimmt die Freigabe sofort zurück.', target: '#teamShare' },
      { title: 'Für die Community', text: 'Angemeldet veröffentlichst du unter „Für die Community veröffentlichen“ deine Tags und Torbeschreibungen dieses Videos für alle, als Momentaufnahme und ohne deinen Namen. Spieler, Aufstellungen, Torhüter und Kommentare bleiben dabei immer bei dir. Andere sehen die Tags auf der Szenen-Seite, wenn sie keine eigenen haben. Jede Veröffentlichung ist eine neue Version; „Zurückziehen“ löscht alle. Voraussetzung ist ein veröffentlichter Sync.', target: '#community' }
    ],
    tips: [
      'Jede Szene wird einmal aus Sicht des handelnden Teams getaggt. Die Gegenseite (Save, Block, Ballverlust …) entsteht im Export automatisch.',
      'Penaltyschießen: Setz im Sync den Beginn des Penaltyschießens, dann zählt jeder Penalty-Tag danach als Versuch (ohne gesetzten Beginn das Häkchen „Penaltyschießen“ setzen; nach dem ersten Versuch läuft es auch nach dem Neuladen weiter). Pro Versuch V = verwandelt, X = nicht verwandelt, das Team wechselt automatisch und „Neue Tags für“ zeigt das nächste Team. Beginnt das andere Team, stell beim ersten Versuch im Nachtrag das Team um. Der Saisonmanager kennt nur das entscheidende Tor, alle Versuche taggst du selbst.',
      'Das Kettensymbol in der Tag-Liste kopiert einen Link zur Szene des Tags. Wer ihn öffnet, sieht das Video ab dieser Stelle, aber nicht deine Tags; dafür gibt es „Link teilen“.',
      'Unter „Export“ wählst du, welche Tags zusätzlich als YouTube-Kapitel erscheinen: verschossene Penaltys, Penaltyschießen, Torhüter raus, besondere Ereignisse.',
      'Schüsse mit Position exportierst du als CSV oder JSON. Für die Weitergabe gibt es „Pseudonym statt Name“ oder „ohne Spieler“: Schüsse sind Leistungsdaten einzelner Spieler. Jugendspieler stehen immer nur mit Rückennummer drin.',
      'Ohne Account liegen Tags nur in deinem Browser; angemeldet gleichen sie sich mit deinen anderen Geräten ab. Sichere sie zwischendurch über „Tags speichern“ im Reiter „Tags“. Hast du in zwei Browsern getaggt, nimm in der Übersicht „Alle Stände sichern“ und im anderen Browser „Sicherung einspielen“; für ein einzelnes Spiel speichere die Tags im einen und nimm im anderen „Tags hinzufügen“ (oder schick dir „Link teilen“ und wähle dort „Mit eigenem Stand zusammenführen“). Doppelte Tags werden erkannt, „Tags laden“ dagegen ersetzt.'
    ]
  },
  view: {
    label: 'Ansehen',
    intro: 'Im Modus Ansehen schaust du dir die Szenen eines Spiels an. Verändern lässt sich hier nichts.',
    steps: [
      { title: 'Video freigeben', text: 'Klick auf „YouTube-Video laden“.', target: '.player-wrap' },
      { title: 'Szenen abspielen', text: 'Klick auf ein Tor, eine Strafe oder einen Tag in der Ereignis- bzw. Tag-Liste. Das Video springt kurz vor die Szene und spielt sie ab.', target: '#events' },
      { title: 'Tags und Statistik', text: 'In den Reitern „Tags“ und „Statistik“ findest du die zusätzlichen Szenen und Auswertungen, sofern sie getaggt wurden.', target: '.tabs' },
      { title: 'Tempo', text: 'Mit 0,5× bis 2× siehst du Szenen langsamer oder schneller.', target: '.rates' },
      { title: 'Präsentieren', text: '„Präsentieren“ oben zeigt die Szenen dieses Spiels nacheinander im Vollbild oder auf einem zweiten Bildschirm, z. B. in der Videobesprechung. Bei einem geteilten Link sind die Tags dabei. Du wählst Team und Kategorien, etwa Tore und Überzahl.', target: '#presentLink' }
    ],
    tips: ['Tastatur: K oder Leertaste Play/Pause, J/L ±5 s, H/Ö ±30 s, − / + Tempo, N nächstes Ereignis. Alle Kürzel zeigt die Taste „?“ bzw. ⌨ oben rechts.', 'Szenen und Tags sind nur dort zu sehen, wo sie gesetzt wurden, oder über einen geteilten Link. Fehlt beides, bekommst du einen Hinweis in der Ereignisliste.', 'Eine Szene weiterschicken: Ereignis antippen und „Link zur Szene kopieren“ bzw. „Szene teilen“, bei Tags über das Kettensymbol.', 'Alle Szenen eines Teams über die ganze Saison, etwa alle Überzahlspiele oder alle Tore und Vorlagen eines Spielers, findest du oben unter „Szenen“. Dort erscheinen alle Spiele mit Sync.']
  }
};

// Wurde die Anleitung für diesen Modus schon automatisch gezeigt?
const KEY = 'floortag:intro-seen';
export function introSeen(mode) {
  try { return !!(JSON.parse(localStorage.getItem(KEY) || '{}')[mode]); } catch (e) { return true; }
}
export function markIntroSeen(mode) {
  try {
    const seen = JSON.parse(localStorage.getItem(KEY) || '{}');
    seen[mode] = true;
    localStorage.setItem(KEY, JSON.stringify(seen));
  } catch (e) { /* ohne Speicher erscheint die Anleitung eben erneut */ }
}
