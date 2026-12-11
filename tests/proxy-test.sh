#!/usr/bin/env bash
# Testet web/api/game.php gegen einen gefälschten Saisonmanager.
# Aufruf im Repo-Wurzelverzeichnis: bash tests/proxy-test.sh
set -u
cd "$(dirname "$0")/.."

UP=18790 PX=18791
TMP=$(mktemp -d)
HITS="$TMP/hits"; : > "$HITS"
CACHE=web/api/cache
BACKUP="$TMP/cache-backup"; mkdir -p "$BACKUP"
# Vorhandenen Cache sichern, Test startet leer
find "$CACHE" -maxdepth 1 -name '*.json' -exec mv {} "$BACKUP/" \;

SMTP=18792; MAILS="$TMP/mails"; mkdir -p "$MAILS"
HITS_FILE="$HITS" php -S 127.0.0.1:$UP tests/fake-upstream.php >/dev/null 2>&1 & UPID=$!; disown
php tests/fake-smtp.php $SMTP "$MAILS" >/dev/null 2>&1 & SMTPID=$!; disown
SM_KEY=test-key SM_UPSTREAM="http://127.0.0.1:$UP/" FT_DB_DSN="sqlite:$TMP/floortag.sqlite" \
  FT_SMTP_HOST=127.0.0.1 FT_SMTP_PORT=$SMTP FT_SMTP_SECURE=none FT_SMTP_USER=test-user FT_SMTP_PASS=test-pass \
  FT_MAIL_FROM=noreply@example.org FT_BASE_URL="http://127.0.0.1:$PX" \
  php -S 127.0.0.1:$PX -t web >/dev/null 2>&1 & PXPID=$!; disown
cleanup() {
  kill $UPID $PXPID $SMTPID 2>/dev/null
  rm -f "$CACHE"/*.json "$CACHE"/*.tmp
  find "$BACKUP" -name '*.json' -exec mv {} "$CACHE/" \;
  rm -rf "$TMP"
}
trap cleanup EXIT
sleep 0.7

FAILS=0
# check <Name> <erwarteter Status> <erwarteter X-Cache oder -> <URL-Pfad>
check() {
  local name=$1 want=$2 wantCache=$3 path=$4
  local out status cache
  out=$(curl -s -D "$TMP/h" -o "$TMP/body" -w '%{http_code}' "http://127.0.0.1:$PX$path")
  status=$out
  cache=$(grep -i '^x-cache:' "$TMP/h" | tr -d '\r' | awk '{print $2}')
  if [[ $status == "$want" && ( $wantCache == - || $cache == "$wantCache" ) ]]; then
    echo "ok    $name ($status ${cache:-})"
  else
    echo "FEHLER $name: erwartet $want/$wantCache, bekommen $status/${cache:-}"; FAILS=$((FAILS+1))
  fi
}
upstream_hits() { wc -l < "$HITS" | tr -d ' '; }

check "Erster Abruf geht zum Saisonmanager" 200 MISS "/api/game.php?id=58668"
check "Zweiter Abruf kommt aus dem Cache"   200 HIT  "/api/game.php?id=58668"
[[ $(upstream_hits) == 1 ]] && echo "ok    Saisonmanager nur einmal gefragt" || { echo "FEHLER Saisonmanager $(upstream_hits)-mal gefragt"; FAILS=$((FAILS+1)); }
grep -q '"id": *58668' "$TMP/body" && echo "ok    Antwort enthält das Spiel" || { echo "FEHLER Antwort ohne Spiel"; FAILS=$((FAILS+1)); }
grep -qi 'test-key' "$TMP/body" "$TMP/h" && { echo "FEHLER Key taucht in der Antwort auf"; FAILS=$((FAILS+1)); } || echo "ok    Key taucht nicht in der Antwort auf"
grep -qi '^access-control-allow-origin' "$TMP/h" && { echo "FEHLER CORS-Header gesetzt"; FAILS=$((FAILS+1)); } || echo "ok    Kein CORS-Header"

check "Highlights: erster Abruf"    200 MISS "/api/game.php?id=58845&highlights=1"
grep -q '"video_id":"jstvUBMlqoY"' "$TMP/body" && grep -q '"start":843' "$TMP/body" && echo "ok    Highlights: Torszene mit Video-ID" || { echo "FEHLER Highlights: $(cat "$TMP/body")"; FAILS=$((FAILS+1)); }
grep -q 'Spieler\|"mark"' "$TMP/body" && { echo "FEHLER Highlights enthalten Namen oder andere Szenen"; FAILS=$((FAILS+1)); } || echo "ok    Highlights ohne Namen und ohne andere Szenen"
check "Highlights: aus dem Cache"   200 HIT "/api/game.php?id=58845&highlights=1"
check "Highlights: Spiel ohne Tablet" 200 MISS "/api/game.php?id=58668&highlights=1"
grep -q '"scenes":\[\]' "$TMP/body" && echo "ok    Highlights: ohne Tablet keine Szenen" || { echo "FEHLER Highlights ohne Tablet: $(cat "$TMP/body")"; FAILS=$((FAILS+1)); }
check "Highlights: ungültige ID"    400 - "/api/game.php?id=x&highlights=1"

check "Ungültige ID"              400 - "/api/game.php?id=abc"
check "ID fehlt"                  400 - "/api/game.php"
check "Pfad-Trick wird abgewiesen" 400 - "/api/game.php?id=1/../../leagues"
check "Unbekanntes Spiel"         404 - "/api/game.php?id=123"
grep -q 'gibt es im Saisonmanager nicht' "$TMP/body" && echo "ok    Verständliche Fehlermeldung" || { echo "FEHLER Fehlermeldung: $(cat "$TMP/body")"; FAILS=$((FAILS+1)); }

check "Laufendes Spiel"           200 MISS "/api/game.php?id=77"
touch -t "$(date -v-2M +%Y%m%d%H%M.%S)" "$CACHE/game-77.json"
check "Laufendes Spiel nach 2 Min. neu geholt" 200 MISS "/api/game.php?id=77"

# Liga-Spielplan
check "Spielplan: erster Abruf"    200 MISS "/api/league.php?id=2449"
python3 -I - "$TMP/body" <<'PY' && echo "ok    Spielplan kompakt mit Liganame" || { echo "FEHLER Spielplan-Inhalt"; FAILS=$((FAILS+1)); }
import json, sys
d = json.load(open(sys.argv[1]))
assert d['league']['name'] == '2. FBL Herren Nord/West' and d['league']['period_length'] == 20, d['league']
assert d['league']['day_titles'] == {'3': '3. Spieltag', '9': '9. Spieltag'}
assert [g['id'] for g in d['games']] == [58668, 58700]
assert d['games'][0] == {'id': 58668, 'date': '2026-10-10', 'time': '18:00', 'home': 'Baltic Storms', 'guest': 'TV Eiche Horn Bremen', 'result': '5:4', 'video': None, 'day': 3}, d['games'][0]
assert d['games'][1]['result'] is None
assert 'referees' not in json.dumps(d) and 'logo' not in json.dumps(d) and 'banner' not in json.dumps(d)
PY
check "Ligenliste"                  200 MISS "/api/league.php?list=1"
python3 -I - "$TMP/body" <<'PY' && echo "ok    Ligenliste: aktuelle Saison, sortiert" || { echo "FEHLER Ligenliste $(cat "$TMP/body")"; FAILS=$((FAILS+1)); }
import json, sys
d = json.load(open(sys.argv[1]))
assert [l['id'] for l in d['leagues']] == [2447, 2449], d
PY
check "Ligenliste aus dem Cache"    200 HIT  "/api/league.php?list=1"
check "Spielplan aus dem Cache"     200 HIT  "/api/league.php?id=2449"
check "Spielplan: ungültige ID"     400 -    "/api/league.php?id=abc"
check "Spielplan: unbekannte Liga"  404 -    "/api/league.php?id=1"

# Veröffentlichte Syncs
# post <Name> <erwarteter Status> <JSON-Datei>
post() {
  local status
  status=$(curl -s -o "$TMP/body" -w '%{http_code}' -X POST -H 'Content-Type: application/json' --data-binary "@$3" "http://127.0.0.1:$PX/api/sync.php")
  if [[ $status == "$2" ]]; then echo "ok    $1 ($status)"; else echo "FEHLER $1: erwartet $2, bekommen $status $(cat "$TMP/body")"; FAILS=$((FAILS+1)); fi
}
json() { python3 -I -c "import json,sys; d=json.load(open('$TMP/body')); print($1)"; }
cat > "$TMP/pub1.json" <<'J'
{"game_id": 58668, "video_id": "lfIFpRsE55I", "sync": {"format": "floortag-sync", "version": 2, "periods": {"1": {"start": 300, "end": 1920}, "9": {"start": 1}},
 "events": [{"event_id": 1, "period": 1, "time": "6:04", "video_sec": 900}, {"event_id": "x", "video_sec": 5}], "free_anchors": [], "not_in_video": [6],
 "game_time_fixes": [{"event_id": 2, "time": "7:05"}, {"event_id": 3, "time": "<b>"}, {"event_id": "y", "time": "1:00"}],
 "pp_starts": [{"event_id": 4, "video_sec": 2135}, {"event_id": 5, "video_sec": "x"}], "pp_delay_sec": 40,
 "period_length_sec": 1200, "tags": [{"code": "shot"}], "kommentar": "Max Mustermann"}}
J
check "Leere Übersicht der Syncs"            200 - "/api/sync.php?index=1"
[[ $(cat "$TMP/body") == "{}" ]] && echo "ok    Leere Übersicht als {}" || { echo "FEHLER leere Übersicht $(cat "$TMP/body")"; FAILS=$((FAILS+1)); }
post "Sync veröffentlichen"                 200 "$TMP/pub1.json"
TOKEN=$(json "d.get('token','')")
[[ ${#TOKEN} == 32 ]] && echo "ok    Bearbeitungsschlüssel erhalten" || { echo "FEHLER kein Schlüssel"; FAILS=$((FAILS+1)); }
check "Veröffentlichten Sync lesen"          200 - "/api/sync.php?video=lfIFpRsE55I"
python3 -I - "$TMP/body" <<'PY' && echo "ok    Nur Sync-Felder gespeichert" || { echo "FEHLER gespeicherter Inhalt"; FAILS=$((FAILS+1)); }
import json, sys
d = json.load(open(sys.argv[1])); s = d['sync']; raw = json.dumps(d)
assert d['version'] == 1 and d['game_id'] == 58668
assert list(s['periods']) == ['1'] and [e['event_id'] for e in s['events']] == [1] and s['not_in_video'] == [6]
assert s['game_time_fixes'] == [{'event_id': 2, 'time': '7:05'}]
assert s['pp_starts'] == [{'event_id': 4, 'video_sec': 2135.0}] and s['pp_delay_sec'] == 40
assert 'tags' not in s and 'Mustermann' not in raw and 'token' not in raw
PY
post "Ohne Schlüssel und ohne Neues"       200 "$TMP/pub1.json"
[[ $(json "d['unchanged'], d['version']") == "True 1" ]] && echo "ok    Nichts geändert, Version 1" || { echo "FEHLER unverändert $(cat "$TMP/body")"; FAILS=$((FAILS+1)); }
python3 -I -c "import json;d=json.load(open('$TMP/pub1.json'));d['token']='$TOKEN';d['sync']['events'].append({'event_id':2,'video_sec':1100});json.dump(d,open('$TMP/pub2.json','w'))"
post "Ändern mit Schlüssel"                 200 "$TMP/pub2.json"
[[ $(json "d['version']") == 2 && -z $(json "d.get('token','')") ]] && echo "ok    Version 2, kein neuer Schlüssel" || { echo "FEHLER Version 2"; FAILS=$((FAILS+1)); }
check "Versionen auflisten"                  200 - "/api/sync.php?video=lfIFpRsE55I&versions=1"
[[ $(json "[v['version'] for v in d['versions']]") == "[2, 1]" ]] && echo "ok    Versionen 2 und 1" || { echo "FEHLER Versionsliste"; FAILS=$((FAILS+1)); }
check "Ältere Version lesen"                 200 - "/api/sync.php?video=lfIFpRsE55I&v=1"
[[ $(json "len(d['sync']['events'])") == 1 ]] && echo "ok    Version 1 unverändert" || { echo "FEHLER Version 1"; FAILS=$((FAILS+1)); }
check "Übersicht der Syncs"                  200 - "/api/sync.php?index=1"
[[ $(json "d['lfIFpRsE55I']['game_id'], d['lfIFpRsE55I']['version'], d['lfIFpRsE55I']['periods']") == "58668 2 1" ]] && echo "ok    Index aktuell" || { echo "FEHLER Index $(cat "$TMP/body")"; FAILS=$((FAILS+1)); }
[[ $(json "d['lfIFpRsE55I'].get('home'), d['lfIFpRsE55I'].get('league_id')") == "Baltic Storms 2449" ]] && echo "ok    Index mit Teams und Liga" || { echo "FEHLER Index ohne Eckdaten $(cat "$TMP/body")"; FAILS=$((FAILS+1)); }
# Ohne Schlüssel: Ergänzungen sofort, Änderungen als Vorschlag
python3 -I -c "import json;d=json.load(open('$TMP/pub2.json'));d.pop('token');d['sync']['events'].append({'event_id':3,'period':1,'time':'15:37','video_sec':1300});d['sync']['periods']['2']={'start':2500,'end':None};json.dump(d,open('$TMP/pub5.json','w'))"
post "Ohne Schlüssel: nur Ergänzungen"      200 "$TMP/pub5.json"
[[ $(json "d['version'], d['added'], d['changes'], d['proposal']") == "3 2 0 None" ]] && echo "ok    Ergänzungen als Version 3" || { echo "FEHLER Ergänzungen $(cat "$TMP/body")"; FAILS=$((FAILS+1)); }
python3 -I -c "import json;d=json.load(open('$TMP/pub5.json'));d['sync']['events'][0]['video_sec']=905;d['sync']['events'].append({'event_id':7,'period':2,'time':'3:00','video_sec':2700});json.dump(d,open('$TMP/pub6.json','w'))"
post "Ohne Schlüssel: Änderung und Ergänzung" 200 "$TMP/pub6.json"
PROP=$(json "d['proposal']")
[[ $(json "d['version'], d['added'], d['changes']") == "4 1 1" && ${#PROP} == 8 ]] && echo "ok    Ergänzung als Version 4, Änderung als Vorschlag" || { echo "FEHLER gemischt $(cat "$TMP/body")"; FAILS=$((FAILS+1)); }
check "Version 4 lesen"                      200 - "/api/sync.php?video=lfIFpRsE55I"
[[ $(json "sorted((e['event_id'], float(e['video_sec'])) for e in d['sync']['events'])") == "[(1, 900.0), (2, 1100.0), (3, 1300.0), (7, 2700.0)]" ]] && echo "ok    Gesetztes bleibt, Ergänzung ist drin" || { echo "FEHLER Version 4 $(cat "$TMP/body")"; FAILS=$((FAILS+1)); }
post "Derselbe Vorschlag noch einmal"       200 "$TMP/pub6.json"
[[ $(json "d['proposal'], d['added']") == "$PROP 0" ]] && echo "ok    Kein doppelter Vorschlag" || { echo "FEHLER doppelt $(cat "$TMP/body")"; FAILS=$((FAILS+1)); }
check "Vorschläge lesen"                     200 - "/api/sync.php?video=lfIFpRsE55I&proposals=1"
[[ $(json "len(d['proposals']), [(c['key'], float(c['old']), float(c['new'])) for c in d['proposals'][0]['changes']]") == "1 [('e1', 900.0, 905.0)]" ]] && echo "ok    Ein Vorschlag: Tor 1 von 900 auf 905" || { echo "FEHLER Vorschläge $(cat "$TMP/body")"; FAILS=$((FAILS+1)); }
printf '{"action":"accept","video_id":"lfIFpRsE55I","proposal_id":"%s","token":"%s"}' "$PROP" "0000" > "$TMP/acc0.json"
post "Übernehmen mit falschem Schlüssel"    403 "$TMP/acc0.json"
printf '{"action":"accept","video_id":"lfIFpRsE55I","proposal_id":"%s","token":"%s"}' "$PROP" "$TOKEN" > "$TMP/acc1.json"
post "Vorschlag übernehmen"                 200 "$TMP/acc1.json"
[[ $(json "d['version']") == 5 ]] && echo "ok    Übernommen als Version 5" || { echo "FEHLER Übernehmen $(cat "$TMP/body")"; FAILS=$((FAILS+1)); }
check "Version 5 lesen"                      200 - "/api/sync.php?video=lfIFpRsE55I"
[[ $(json "sorted((e['event_id'], float(e['video_sec'])) for e in d['sync']['events'])") == "[(1, 905.0), (2, 1100.0), (3, 1300.0), (7, 2700.0)]" ]] && echo "ok    Änderung drin, Ergänzungen erhalten" || { echo "FEHLER Version 5 $(cat "$TMP/body")"; FAILS=$((FAILS+1)); }
post "Übernommener Vorschlag ist weg"       404 "$TMP/acc1.json"
python3 -I -c "import json;d=json.load(open('$TMP/pub6.json'));d['sync']['events'][0]['video_sec']=905;d['sync']['not_in_video']=[];json.dump(d,open('$TMP/pub7.json','w'))"
post "Entfernen wird Vorschlag"             200 "$TMP/pub7.json"
PROP2=$(json "d['proposal']")
printf '{"action":"reject","video_id":"lfIFpRsE55I","proposal_id":"%s","token":"%s"}' "$PROP2" "$TOKEN" > "$TMP/rej.json"
post "Vorschlag verwerfen"                  200 "$TMP/rej.json"
[[ $(json "d['version']") == 5 ]] && echo "ok    Verworfen, Version bleibt 5" || { echo "FEHLER Verwerfen $(cat "$TMP/body")"; FAILS=$((FAILS+1)); }
python3 -I -c "import json;d=json.load(open('$TMP/pub6.json'));d['token']='f'*32;json.dump(d,open('$TMP/pub8.json','w'))"
post "Falscher Schlüssel beim Veröffentlichen" 403 "$TMP/pub8.json"
check "Ohne Sync: 404"                       404 - "/api/sync.php?video=aaaaaaaaaaa"
check "Ungültige Video-ID"                   400 - "/api/sync.php?video=x"
python3 -I -c "import json;d=json.load(open('$TMP/pub1.json'));d['game_id']=123;d['video_id']='bbbbbbbbbbb';json.dump(d,open('$TMP/pub3.json','w'))"
post "Unbekanntes Spiel"                    404 "$TMP/pub3.json"
python3 -I -c "import json;d=json.load(open('$TMP/pub1.json'));d['video_id']='ccccccccccc';d['sync']['pad']='x'*250000;json.dump(d,open('$TMP/pub4.json','w'))"
post "Zu groß"                              413 "$TMP/pub4.json"
grep -aq "$TOKEN" "$TMP"/floortag.sqlite* && { echo "FEHLER Schlüssel im Klartext"; FAILS=$((FAILS+1)); } || echo "ok    Schlüssel nicht im Klartext gespeichert"
grep -aq "Mustermann" "$TMP"/floortag.sqlite* && { echo "FEHLER Fremde Felder gespeichert"; FAILS=$((FAILS+1)); } || echo "ok    Keine fremden Felder in der Datenbank"

# Ausfall des Saisonmanagers: alte Kopie ausliefern
touch -t "$(date -v-2M +%Y%m%d%H%M.%S)" "$CACHE/game-77.json"
kill $UPID 2>/dev/null; sleep 0.3
check "Ausfall: alte Kopie wird geliefert" 200 STALE "/api/game.php?id=77"
check "Ausfall ohne Kopie"         502 - "/api/game.php?id=555"

# Budget: erschöpftes Budget blockiert neue Abrufe
echo "{\"minute\": $(( $(date +%s) / 60 )), \"count\": 999}" > "$CACHE/budget.json"
# Zustand des Backends (Datenbank als SQLite-Datei im Temp-Ordner)
check "Status: Datenbank erreichbar" 200 - "/api/status.php"
json "d == {'ok': True, 'database': 'ok', 'schema': d['schema']} and d['schema'] >= 1" | grep -q True && echo "ok    Status mit Schema-Stand, ohne Details" || { echo "FEHLER Status $(cat "$TMP/body")"; FAILS=$((FAILS+1)); }
check "Status ein zweites Mal"       200 - "/api/status.php"

# ===== Anmeldung per Link in der E-Mail (Fake-SMTP) =====
JAR="$TMP/cookies"
# auth <Name> <erwarteter Status> <JSON> [Content-Type]
auth() {
  local status
  status=$(curl -s -b "$JAR" -c "$JAR" -D "$TMP/h" -o "$TMP/body" -w '%{http_code}' -X POST -H "Content-Type: ${4:-application/json}" --data-binary "$3" "http://127.0.0.1:$PX/api/auth.php")
  if [[ $status == "$2" ]]; then echo "ok    $1 ($status)"; else echo "FEHLER $1: erwartet $2, bekommen $status $(cat "$TMP/body")"; FAILS=$((FAILS+1)); fi
}
me() { curl -s -b "$JAR" -c "$JAR" -o "$TMP/body" "http://127.0.0.1:$PX/api/auth.php"; json "(d['user'] or {}).get('email')"; }
mails() { ls "$MAILS"/*.eml 2>/dev/null | wc -l | tr -d ' '; }
# Link aus der n-ten Mail: gibt den Code aus und prüft Kopfzeilen und Text
mailcode() { python3 -I - "$MAILS/$1.eml" "$MAILS/$1.auth" "$2" <<'PY'
import sys, email, re
from email.header import decode_header
m = email.message_from_bytes(open(sys.argv[1], 'rb').read())
subj = ''.join(t.decode(c or 'ascii') if isinstance(t, bytes) else t for t, c in decode_header(m['Subject']))
body = m.get_payload(decode=True).decode('utf-8')
assert subj == 'Anmelden bei FloorTag', subj
assert m['To'] == '<%s>' % sys.argv[3] and 'noreply@example.org' in m['From'], (m['To'], m['From'])
assert open(sys.argv[2]).read() == 'test-user\ntest-pass'
assert '„Jetzt anmelden“' in body
code = re.search(r'/anmelden\.html#code=([\w-]+)', body).group(1)
assert len(code) == 32, code
print(code)
PY
}

[[ $(me) == None ]] && echo "ok    Ohne Cookie nicht angemeldet" || { echo "FEHLER angemeldet ohne Cookie"; FAILS=$((FAILS+1)); }
auth "Anmeldung: nur JSON"                415 '{"action":"request","email":"test@example.org"}' "text/plain"
auth "Anmeldung: ungültige Adresse"        400 '{"action":"request","email":"kein-at"}'
auth "Anmeldung: Link anfordern"           200 '{"action":"request","email":" Test@Example.org "}'
CODE=$(mailcode 1 test@example.org) && echo "ok    Mail mit Link, Betreff, Absender und SMTP-Anmeldung" || { echo "FEHLER Mail"; FAILS=$((FAILS+1)); }
grep -aq -- "$CODE" "$TMP"/floortag.sqlite* && { echo "FEHLER Code im Klartext gespeichert"; FAILS=$((FAILS+1)); } || echo "ok    Code nicht im Klartext gespeichert"
auth "Anmeldung: Code einlösen"            200 "{\"action\":\"verify\",\"code\":\"$CODE\"}"
grep -i '^set-cookie: ft_session=' "$TMP/h" | grep -qi 'httponly' && grep -i '^set-cookie: ft_session=' "$TMP/h" | grep -qi 'samesite=lax' \
  && echo "ok    Session-Cookie HttpOnly und SameSite=Lax" || { echo "FEHLER Cookie $(grep -i set-cookie "$TMP/h")"; FAILS=$((FAILS+1)); }
[[ $(me) == test@example.org ]] && echo "ok    Angemeldet, Adresse klein geschrieben" || { echo "FEHLER nicht angemeldet $(cat "$TMP/body")"; FAILS=$((FAILS+1)); }
auth "Anmeldung: Code ein zweites Mal"     400 "{\"action\":\"verify\",\"code\":\"$CODE\"}"
auth "Anmeldung: zweite Mail"              200 '{"action":"request","email":"test@example.org"}'
auth "Anmeldung: dritte Mail"              200 '{"action":"request","email":"test@example.org"}'
auth "Anmeldung: vierte Mail sieht gleich aus" 200 '{"action":"request","email":"test@example.org"}'
[[ $(mails) == 3 ]] && echo "ok    Höchstens drei Mails pro Adresse und Stunde" || { echo "FEHLER $(mails) Mails"; FAILS=$((FAILS+1)); }
auth "Anmeldung: Mailserver lehnt ab"      502 '{"action":"request","email":"fehler@example.org"}'
auth "Passkeys: Liste angemeldet"          200 '{"action":"passkey_list"}'
[[ $(json "d['passkeys']") == "[]" ]] && echo "ok    Noch keine Passkeys" || { echo "FEHLER Passkeys $(cat "$TMP/body")"; FAILS=$((FAILS+1)); }
auth "Passkeys: Optionen zum Anlegen"      200 '{"action":"passkey_options"}'
[[ $(json "d['options']['rp']['id'] + ' ' + d['options']['user']['name'] + ' ' + d['options']['authenticatorSelection']['userVerification']") == "127.0.0.1 test@example.org required" ]] \
  && echo "ok    Optionen mit RP-ID aus FT_BASE_URL und Adresse" || { echo "FEHLER Optionen $(cat "$TMP/body")"; FAILS=$((FAILS+1)); }
auth "Passkeys: unvollständige Antwort"    400 '{"action":"passkey_add","credential":{"response":{}}}'
fav() { curl -s -b "$JAR" -c "$JAR" -o "$TMP/body" -w '%{http_code}' "$@" "http://127.0.0.1:$PX/api/favorites.php"; }
[[ $(fav) == 200 ]] && [[ $(json "d['favorites']") == "[]" ]] && echo "ok    Sterne: leer" || { echo "FEHLER Sterne lesen $(cat "$TMP/body")"; FAILS=$((FAILS+1)); }
[[ $(fav -X POST -H "Content-Type: application/json" --data-binary '{"action":"apply","add":[{"k":"game:58668:lfIFpRsE55I","t":"game","title":"Baltic Storms – TV Eiche Horn Bremen","sub":"","href":"./?spiel=58668&video=lfIFpRsE55I"},{"k":"game:1:x","t":"game","title":"X","href":"javascript:alert(1)"}],"remove":[]}') == 200 ]] \
  && [[ $(json "[f['k'] for f in d['favorites']]") == "['game:58668:lfIFpRsE55I']" ]] && echo "ok    Sterne: speichern, ungültiger Link fällt weg" || { echo "FEHLER Sterne speichern $(cat "$TMP/body")"; FAILS=$((FAILS+1)); }
[[ $(fav -X POST -H "Content-Type: text/plain" --data-binary '{"action":"apply"}') == 415 ]] && echo "ok    Sterne: nur JSON" || { echo "FEHLER Sterne ohne JSON"; FAILS=$((FAILS+1)); }
auth "Abmelden"                            200 '{"action":"logout"}'
[[ $(fav) == 401 ]] && echo "ok    Sterne: ohne Anmeldung nicht lesbar" || { echo "FEHLER Sterne ohne Anmeldung $(cat "$TMP/body")"; FAILS=$((FAILS+1)); }
auth "Passkeys: Liste ohne Anmeldung"      401 '{"action":"passkey_list"}'
auth "Passkeys: Anmelde-Optionen ohne Anmeldung" 200 '{"action":"passkey_login_options"}'
[[ $(json "len(d['options']['challenge']) == 43 and d['options']['allowCredentials'] == []") == True ]] \
  && echo "ok    Anmelde-Challenge ohne Adresse" || { echo "FEHLER Anmelde-Optionen $(cat "$TMP/body")"; FAILS=$((FAILS+1)); }
auth "Passkeys: Anmeldung mit falscher Challenge" 400 '{"action":"passkey_login","credential":{"id":"AAAA","response":{"clientDataJSON":"e30"}}}'
[[ $(me) == None ]] && echo "ok    Nach dem Abmelden nicht mehr angemeldet" || { echo "FEHLER noch angemeldet"; FAILS=$((FAILS+1)); }
auth "Löschen ohne Anmeldung"              401 '{"action":"delete"}'
auth "Zweiter Account: Link anfordern"     200 '{"action":"request","email":"zwei@example.org"}'
CODE2=$(mailcode 4 zwei@example.org)
auth "Zweiter Account: anmelden"           200 "{\"action\":\"verify\",\"code\":\"$CODE2\"}"
auth "Account löschen"                     200 '{"action":"delete"}'
[[ $(me) == None ]] && echo "ok    Nach dem Löschen nicht mehr angemeldet" || { echo "FEHLER nach Löschen angemeldet"; FAILS=$((FAILS+1)); }
[[ $(python3 -I -c "import sqlite3; c=sqlite3.connect('$TMP/floortag.sqlite'); print(c.execute(\"select count(*) from users where email='zwei@example.org'\").fetchone()[0], c.execute('select count(*) from users').fetchone()[0])") == "0 1" ]] \
  && echo "ok    Gelöschter Account ist weg, der andere bleibt" || { echo "FEHLER Account nicht gelöscht"; FAILS=$((FAILS+1)); }

# ===== Teams (zwei Accounts mit eigenen Cookie-Dosen) =====
# team <Name> <erwarteter Status> <JSON>   (POST mit $JAR)
team() {
  local status
  status=$(curl -s -b "$JAR" -c "$JAR" -o "$TMP/body" -w '%{http_code}' -X POST -H "Content-Type: application/json" --data-binary "$3" "http://127.0.0.1:$PX/api/teams.php")
  if [[ $status == "$2" ]]; then echo "ok    $1 ($status)"; else echo "FEHLER $1: erwartet $2, bekommen $status $(cat "$TMP/body")"; FAILS=$((FAILS+1)); fi
}
tget() { curl -s -b "$JAR" -o "$TMP/body" -w '%{http_code}' "http://127.0.0.1:$PX/api/teams.php${1:-}"; }
expect() { json "$2" | grep -q True && echo "ok    $1" || { echo "FEHLER $1 $(cat "$TMP/body")"; FAILS=$((FAILS+1)); }; }
JAR="$TMP/trainer"
[[ $(tget) == 401 ]] && echo "ok    Teams ohne Anmeldung: 401" || { echo "FEHLER Teams ohne Anmeldung"; FAILS=$((FAILS+1)); }
auth "Trainer: Link anfordern"             200 '{"action":"request","email":"trainer@example.org"}'
auth "Trainer: anmelden"                   200 "{\"action\":\"verify\",\"code\":\"$(mailcode 5 trainer@example.org)\"}"
curl -s -b "$JAR" -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: text/plain' --data '{"action":"create","name":"X"}' "http://127.0.0.1:$PX/api/teams.php" | grep -q 415 \
  && echo "ok    Team: Formular statt JSON abgelehnt" || { echo "FEHLER Team ohne JSON"; FAILS=$((FAILS+1)); }
team "Team anlegen"                        200 '{"action":"create","name":"Herren 1"}'
TEAM=$(json "d['created']")
expect "Team mit Trainer und Adresse" "d['teams'][0]['name'] == 'Herren 1' and d['teams'][0]['role'] == 'trainer' and d['teams'][0]['members'][0]['email'] == 'trainer@example.org'"
team "Einladungslink"                      200 "{\"action\":\"invite\",\"team\":$TEAM,\"role\":\"member\"}"
LINK=$(json "d['link']"); ICODE=${LINK#*#einladung=}
[[ $LINK == "http://127.0.0.1:$PX/team.html#einladung="* ]] && echo "ok    Link zeigt auf die Basisadresse" || { echo "FEHLER Link $LINK"; FAILS=$((FAILS+1)); }
grep -aq "$ICODE" "$TMP"/floortag.sqlite* && { echo "FEHLER Einladungscode im Klartext gespeichert"; FAILS=$((FAILS+1)); } || echo "ok    Einladungscode nicht im Klartext gespeichert"
JAR="$TMP/mitglied"
[[ $(tget "?einladung=$ICODE") == 200 ]] && json "d" | grep -q "Herren 1" && echo "ok    Einladung ansehen ohne Anmeldung" || { echo "FEHLER Einladung ansehen $(cat "$TMP/body")"; FAILS=$((FAILS+1)); }
[[ $(tget "?einladung=falsch") == 404 ]] && echo "ok    Unbekannte Einladung: 404" || { echo "FEHLER unbekannte Einladung"; FAILS=$((FAILS+1)); }
team "Beitreten ohne Anmeldung"            401 "{\"action\":\"join\",\"code\":\"$ICODE\"}"
auth "Mitglied: Link anfordern"            200 '{"action":"request","email":"mitglied@example.org"}'
auth "Mitglied: anmelden"                  200 "{\"action\":\"verify\",\"code\":\"$(mailcode 6 mitglied@example.org)\"}"
team "Beitreten"                           200 "{\"action\":\"join\",\"code\":\"$ICODE\"}"
expect "Mitglied sieht keine Adressen" "d['joined']['role'] == 'member' and 'members' not in d['teams'][0] and d['teams'][0]['members_count'] == 2 and 'trainer@' not in json.dumps(d)"
MID=$(python3 -I -c "import sqlite3; print(sqlite3.connect('$TMP/floortag.sqlite').execute(\"select id from users where email='mitglied@example.org'\").fetchone()[0])")
team "Mitglied darf nicht umbenennen"      403 "{\"action\":\"rename\",\"team\":$TEAM,\"name\":\"X\"}"
team "Mitglied darf nicht einladen"        403 "{\"action\":\"invite\",\"team\":$TEAM,\"role\":\"trainer\"}"
team "Fremdes Team: 404"                   404 "{\"action\":\"delete\",\"team\":99999}"
team "Unbekannte Aktion"                   400 '{"action":"hack"}'
# ----- Syncs einem Account oder Team zuordnen (Schritt 4b) -----
# spost <Name> <erwarteter Status> <JSON> [Content-Type]   (POST an sync.php mit $JAR)
spost() {
  local status
  status=$(curl -s -b "$JAR" -c "$JAR" -o "$TMP/body" -w '%{http_code}' -X POST -H "Content-Type: ${4:-application/json}" --data-binary "$3" "http://127.0.0.1:$PX/api/sync.php")
  if [[ $status == "$2" ]]; then echo "ok    $1 ($status)"; else echo "FEHLER $1: erwartet $2, bekommen $status $(cat "$TMP/body")"; FAILS=$((FAILS+1)); fi
}
V='"video_id":"lfIFpRsE55I"'
JAR="$TMP/fremd"
spost "Rechte ohne Anmeldung und Schlüssel"  200 "{\"action\":\"access\",$V}"
expect "Fremde dürfen nichts und sehen keinen Eigentümer" "d['can_edit'] is False and d['can_assign'] is False and 'owner' not in d"
JAR="$TMP/trainer"
spost "Rechte mit Schlüssel"                 200 "{\"action\":\"access\",$V,\"token\":\"$TOKEN\"}"
expect "Schlüssel: bearbeiten und zuordnen, noch ohne Eigentümer" "d['can_edit'] and d['can_assign'] and d['owner'] is None and [t['id'] for t in d['teams']] == [$TEAM]"
spost "Zuordnen ohne Schlüssel und Recht"    403 "{\"action\":\"assign\",$V,\"to\":$TEAM}"
spost "Zuordnen an fremdes Team"             404 "{\"action\":\"assign\",$V,\"to\":99999,\"token\":\"$TOKEN\"}"
spost "Dem Team zuordnen"                    200 "{\"action\":\"assign\",$V,\"to\":$TEAM,\"token\":\"$TOKEN\"}"
expect "Gehört jetzt dem Team" "d['owner'] == {'type': 'team', 'id': $TEAM, 'name': 'Herren 1'}"
JAR="$TMP/fremd"
spost "Fremde sehen den Eigentümer nicht"    200 "{\"action\":\"access\",$V}"
expect "Fremde weiter ohne Eigentümer" "'owner' not in d and d['can_edit'] is False"
JAR="$TMP/mitglied"
spost "Mitglied: Rechte über das Team"       200 "{\"action\":\"access\",$V}"
expect "Mitglied darf bearbeiten, nicht zuordnen" "d['can_edit'] and not d['can_assign'] and d['owner']['name'] == 'Herren 1'"
spost "Mitglied: Zuordnung ändern"           403 "{\"action\":\"assign\",$V,\"to\":\"none\"}"
python3 -I -c "import json;d=json.load(open('$TMP/pub6.json'));d['sync']['events'][0]['video_sec']=910;json.dump(d,open('$TMP/pub9.json','w'))"
spost "Mitglied ändert ohne Schlüssel"       200 "$(cat "$TMP/pub9.json")"
expect "Änderung direkt als neue Version, kein Vorschlag" "d['version'] == 6 and 'proposal' not in d"
python3 -I -c "import json;d=json.load(open('$TMP/pub6.json'));d['sync']['events'][0]['video_sec']=915;json.dump(d,open('$TMP/pub10.json','w'))"
spost "Anmeldung zählt nicht bei Formularen" 200 "$(cat "$TMP/pub10.json")" "text/plain"
expect "Ohne JSON nur Vorschlag" "d['version'] == 6 and bool(d['proposal'])"
JAR="$TMP/trainer"
spost "Neuer Sync angemeldet veröffentlichen" 200 "$(python3 -I -c "import json;d=json.load(open('$TMP/pub1.json'));d['video_id']='ccccccccccc';print(json.dumps(d))")"
expect "Neuer Sync gehört dem Account" "d['assigned'] == 'me' and len(d['token']) == 32"
tget >/dev/null
expect "Teamseite listet eigene Syncs und Syncs des Teams" "[s['video_id'] for s in d['my_syncs']] == ['ccccccccccc'] and [s['video_id'] for s in d['teams'][0]['syncs']] == ['lfIFpRsE55I'] and d['teams'][0]['syncs'][0]['home'] == 'Baltic Storms'"
spost "Eigenen Sync ohne Schlüssel ändern"   200 "$(python3 -I -c "import json;d=json.load(open('$TMP/pub1.json'));d['video_id']='ccccccccccc';d['sync']['events'][0]['video_sec']=950;print(json.dumps(d))")"
expect "Account-Inhaber ändert direkt" "d['version'] == 2 and 'proposal' not in d"
JAR="$TMP/trainer"
team "Letzter Trainer tritt nicht aus"     409 "{\"action\":\"leave\",\"team\":$TEAM}"
team "Mitglied zum Trainer machen"         200 "{\"action\":\"role\",\"team\":$TEAM,\"user\":$MID,\"role\":\"trainer\"}"
expect "Zwei Trainer" "d['teams'][0]['trainers_count'] == 2"
team "Link zurückziehen"                   200 "{\"action\":\"revoke\",\"team\":$TEAM,\"invite\":\"$(python3 -I -c "import hashlib,sys; print(hashlib.sha256(sys.argv[1].encode()).hexdigest()[:16])" "$ICODE")\"}"
expect "Keine offenen Links mehr" "d['teams'][0]['invites'] == []"
[[ $(tget "?einladung=$ICODE") == 404 ]] && echo "ok    Zurückgezogener Link: 404" || { echo "FEHLER Link gilt noch"; FAILS=$((FAILS+1)); }
team "Umbenennen"                          200 "{\"action\":\"rename\",\"team\":$TEAM,\"name\":\"Herren 2\"}"
team "Trainer tritt aus (es gibt einen zweiten)" 200 "{\"action\":\"leave\",\"team\":$TEAM}"
expect "Ohne Team" "d['teams'] == []"
JAR="$TMP/mitglied"
team "Mitglied entfernt sich nicht als letzter Trainer" 409 "{\"action\":\"remove\",\"team\":$TEAM,\"user\":$MID}"
team "Team löschen"                        200 "{\"action\":\"delete\",\"team\":$TEAM}"
[[ $(python3 -I -c "import sqlite3; c=sqlite3.connect('$TMP/floortag.sqlite'); print(sum(c.execute(f'select count(*) from {t}').fetchone()[0] for t in ('teams','team_members','team_invites')))") == 0 ]] \
  && echo "ok    Team samt Mitgliedern und Links gelöscht" || { echo "FEHLER Team nicht gelöscht"; FAILS=$((FAILS+1)); }
[[ $(python3 -I -c "import sqlite3; c=sqlite3.connect('$TMP/floortag.sqlite'); print(c.execute('select o.video_id, u.email, o.team_id from sync_owners o join users u on u.id = o.user_id').fetchall(), c.execute('select count(*) from sync_owners').fetchone()[0], c.execute(\"select count(*) from syncs where video_id='lfIFpRsE55I'\").fetchone()[0])") == "[('ccccccccccc', 'trainer@example.org', None)] 1 1" ]] \
  && echo "ok    Team weg: Zuordnung weg, Sync bleibt" || { echo "FEHLER Zuordnung nach Team-Löschen"; FAILS=$((FAILS+1)); }

# ===== Eigener Stand am Account (api/states.php) =====
stpost() {
  local status
  status=$(curl -s -b "$JAR" -c "$JAR" -o "$TMP/body" -w '%{http_code}' -X POST -H "Content-Type: ${4:-application/json}" --data-binary "$3" "http://127.0.0.1:$PX/api/states.php")
  if [[ $status == "$2" ]]; then echo "ok    $1 ($status)"; else echo "FEHLER $1: erwartet $2, bekommen $status $(cat "$TMP/body")"; FAILS=$((FAILS+1)); fi
}
stget() { curl -s -b "$JAR" -o "$TMP/body" -w '%{http_code}' "http://127.0.0.1:$PX/api/states.php${1:-}"; }
JAR="$TMP/fremd"
[[ $(stget) == 401 ]] && echo "ok    Stände ohne Anmeldung: 401" || { echo "FEHLER Stände ohne Anmeldung"; FAILS=$((FAILS+1)); }
JAR="$TMP/trainer"
ST='"game_id":58668,"video_id":"lfIFpRsE55I"'
stpost "Stand: nur JSON"                     415 "{\"action\":\"put\",$ST,\"base_rev\":0}" "text/plain"
stpost "Stand anlegen"                       200 "{\"action\":\"put\",$ST,\"base_rev\":0,\"sync\":{\"periods\":{},\"placed\":{\"11\":900}},\"tags\":{\"tags\":[{\"id\":\"a\",\"v\":10}],\"lineups\":{}},\"meta\":{\"home\":\"Heim\"}}"
expect "Revision 1" "d['rev'] == 1"
stpost "Veraltete Revision"                  409 "{\"action\":\"put\",$ST,\"base_rev\":0,\"sync\":{}}"
expect "Konflikt bringt den aktuellen Stand mit" "d['current']['rev'] == 1 and d['current']['tags']['tags'][0]['id'] == 'a'"
[[ $(stget "?spiel=58668&video=lfIFpRsE55I") == 200 ]] && grep -q '"periods":{}' "$TMP/body" && grep -q '"lineups":{}' "$TMP/body" \
  && echo "ok    Stand lesen, leere Objekte bleiben {}" || { echo "FEHLER Stand lesen $(cat "$TMP/body")"; FAILS=$((FAILS+1)); }
[[ $(stget) == 200 ]] && expect "Liste ohne Inhalte" "d['states'] == [{'game_id': 58668, 'video_id': 'lfIFpRsE55I', 'rev': 1, 'updated': d['states'][0]['updated']}]"
[[ $(stget "?spiel=58668&video=..%2Fx") == 400 ]] && echo "ok    Ungültiges Video: 400" || { echo "FEHLER ungültiges Video"; FAILS=$((FAILS+1)); }
JAR="$TMP/mitglied"
[[ $(stget "?spiel=58668&video=lfIFpRsE55I") == 404 ]] && echo "ok    Anderer Account sieht den Stand nicht" || { echo "FEHLER fremder Stand sichtbar"; FAILS=$((FAILS+1)); }
# Freigabe für ein Team (Schritt 5b)
JAR="$TMP/trainer"
team "Team für Freigaben"                  200 '{"action":"create","name":"Freigaben"}'
FTEAM=$(python3 -I -c "import json;print(json.load(open('$TMP/body'))['teams'][0]['id'])")
team "Einladung für Freigaben"             200 "{\"action\":\"invite\",\"team\":$FTEAM,\"role\":\"member\"}"
FLINK=$(json "d['link']"); FCODE=${FLINK#*#einladung=}
TID=$(python3 -I -c "import sqlite3; print(sqlite3.connect('$TMP/floortag.sqlite').execute(\"select id from users where email='trainer@example.org'\").fetchone()[0])")
stpost "Freigabe ohne Team-ID"               400 "{\"action\":\"share\",$ST}"
stpost "Stand für das Team freigeben"        200 "{\"action\":\"share\",$ST,\"team_id\":$FTEAM}"
expect "Haken gesetzt" "d['exists'] and d['teams'] == [{'id': $FTEAM, 'name': 'Freigaben', 'shared': True}]"
JAR="$TMP/mitglied"
[[ $(stget "?geteilt=1&team=$FTEAM&von=$TID&spiel=58668&video=lfIFpRsE55I") == 404 ]] && echo "ok    Vor dem Beitritt nicht lesbar" || { echo "FEHLER Freigabe ohne Mitgliedschaft"; FAILS=$((FAILS+1)); }
team "Mitglied tritt bei"                  200 "{\"action\":\"join\",\"code\":\"$FCODE\"}"
[[ $(stget "?geteilt=1") == 200 ]] && expect "Mitglied sieht die Freigabe ohne Adresse" "len(d['shared']) == 1 and d['shared'][0]['von_rolle'] == 'trainer' and d['shared'][0]['meta']['home'] == 'Heim' and 'example.org' not in json.dumps(d)"
[[ $(stget "?geteilt=1&team=$FTEAM&von=$TID&spiel=58668&video=lfIFpRsE55I") == 200 ]] && expect "Mitglied liest den Stand" "d['tags']['tags'][0]['id'] == 'a' and d['sync']['periods'] == {}"
stpost "Fremden Stand freigeben geht nicht"  404 "{\"action\":\"share\",$ST,\"team_id\":$FTEAM}"
JAR="$TMP/trainer"
stpost "Freigabe zurücknehmen"               200 "{\"action\":\"unshare\",$ST,\"team_id\":$FTEAM}"
JAR="$TMP/mitglied"
[[ $(stget "?geteilt=1&team=$FTEAM&von=$TID&spiel=58668&video=lfIFpRsE55I") == 404 ]] && echo "ok    Nach dem Zurücknehmen nicht mehr lesbar" || { echo "FEHLER Freigabe noch lesbar"; FAILS=$((FAILS+1)); }
JAR="$TMP/trainer"
stpost "Stand löschen"                       200 "{\"action\":\"delete\",$ST,\"base_rev\":1}"
[[ $(stget "?spiel=58668&video=lfIFpRsE55I") == 404 ]] && echo "ok    Gelöscht" || { echo "FEHLER nicht gelöscht"; FAILS=$((FAILS+1)); }

# ===== Playlisten am Account (api/playlists.php) =====
plpost() {
  local status
  status=$(curl -s -b "$JAR" -c "$JAR" -o "$TMP/body" -w '%{http_code}' -X POST -H "Content-Type: ${4:-application/json}" --data-binary "$3" "http://127.0.0.1:$PX/api/playlists.php")
  if [[ $status == "$2" ]]; then echo "ok    $1 ($status)"; else echo "FEHLER $1: erwartet $2, bekommen $status $(cat "$TMP/body")"; FAILS=$((FAILS+1)); fi
}
plget() { curl -s -b "$JAR" -o "$TMP/body" -w '%{http_code}' "http://127.0.0.1:$PX/api/playlists.php${1:-}"; }
JAR="$TMP/fremd"
[[ $(plget) == 401 ]] && echo "ok    Playlisten ohne Anmeldung: 401" || { echo "FEHLER Playlisten ohne Anmeldung"; FAILS=$((FAILS+1)); }
JAR="$TMP/trainer"
PL='{"id":"PlaylistId01","name":"Überzahl","created":"x","updated":"y","items":[{"id":"aaaaaaaa","g":58668,"v":"lfIFpRsE55I","s":10,"e":20,"code":"Tor BAL","labels":[],"note":"Staffelung"}]}'
plpost "Playlist: nur JSON"                  415 "{\"action\":\"put\",\"id\":\"PlaylistId01\",\"base_rev\":0,\"data\":$PL}" "text/plain"
plpost "Playlist anlegen"                    200 "{\"action\":\"put\",\"id\":\"PlaylistId01\",\"base_rev\":0,\"data\":$PL}"
expect "Playlist: Revision 1" "d['rev'] == 1"
plpost "Playlist: veraltete Revision"        409 "{\"action\":\"put\",\"id\":\"PlaylistId01\",\"base_rev\":0,\"data\":$PL}"
expect "Playlist: Konflikt bringt die aktuelle mit" "d['current']['rev'] == 1 and d['current']['data']['items'][0]['note'] == 'Staffelung'"
plpost "Playlist: ungültige ID"              400 "{\"action\":\"put\",\"id\":\"../x\",\"base_rev\":0,\"data\":$PL}"
[[ $(plget) == 200 ]] && expect "Playlisten: Liste ohne Inhalte" "d['playlists'] == [{'id': 'PlaylistId01', 'rev': 1, 'updated': d['playlists'][0]['updated'], 'team_id': None, 'team_name': None}]"
[[ $(plget "?id=PlaylistId01") == 200 ]] && expect "Playlist lesen" "d['data']['name'] == 'Überzahl'"
JAR="$TMP/mitglied"
[[ $(plget "?id=PlaylistId01") == 404 ]] && echo "ok    Anderer Account sieht die Playlist nicht" || { echo "FEHLER fremde Playlist sichtbar"; FAILS=$((FAILS+1)); }
JAR="$TMP/trainer"
plpost "Playlist löschen"                    200 '{"action":"delete","id":"PlaylistId01","base_rev":1}'
[[ $(plget "?id=PlaylistId01") == 404 ]] && echo "ok    Playlist gelöscht" || { echo "FEHLER Playlist nicht gelöscht"; FAILS=$((FAILS+1)); }
# Team-Playlist: Mitglied gibt frei, Trainer sieht und bearbeitet
JAR="$TMP/mitglied"
MID=$(python3 -I -c "import sqlite3; print(sqlite3.connect('$TMP/floortag.sqlite').execute(\"select id from users where email='mitglied@example.org'\").fetchone()[0])")
TPL='{"id":"TeamPlaylist","name":"Für das Team","items":[]}'
plpost "Team-Playlist anlegen"               200 "{\"action\":\"put\",\"id\":\"TeamPlaylist\",\"base_rev\":0,\"data\":$TPL}"
plpost "Team-Playlist freigeben"             200 "{\"action\":\"team\",\"id\":\"TeamPlaylist\",\"team_id\":$FTEAM}"
plpost "Freigabe für fremdes Team"           404 "{\"action\":\"team\",\"id\":\"TeamPlaylist\",\"team_id\":999999}"
JAR="$TMP/trainer"
[[ $(plget "?team=1") == 200 ]] && expect "Trainer sieht die Team-Playlist ohne Adresse" "len(d['playlists']) == 1 and d['playlists'][0]['name'] == 'Für das Team' and d['playlists'][0]['can_edit'] and 'example.org' not in json.dumps(d)"
plpost "Trainer bearbeitet die Team-Playlist" 200 "{\"action\":\"team_put\",\"von\":$MID,\"id\":\"TeamPlaylist\",\"base_rev\":1,\"data\":{\"id\":\"TeamPlaylist\",\"name\":\"Vom Trainer\",\"items\":[]}}"
JAR="$TMP/mitglied"
[[ $(plget "?id=TeamPlaylist") == 200 ]] && expect "Besitzer sieht die Änderung des Trainers" "d['rev'] == 2 and d['data']['name'] == 'Vom Trainer' and d['team_id'] == $FTEAM"
JAR="$TMP/fremd"
[[ $(plget "?von=$MID&id=TeamPlaylist") == 401 ]] && echo "ok    Team-Playlist ohne Anmeldung: 401" || { echo "FEHLER Team-Playlist ohne Anmeldung"; FAILS=$((FAILS+1)); }
JAR="$TMP/mitglied"
plpost "Team-Playlist wieder privat"         200 '{"action":"team","id":"TeamPlaylist","team_id":null}'
JAR="$TMP/trainer"
[[ $(plget "?von=$MID&id=TeamPlaylist") == 404 ]] && echo "ok    Privat: Trainer sieht sie nicht mehr" || { echo "FEHLER private Playlist sichtbar"; FAILS=$((FAILS+1)); }

# ===== Community-Ebene (api/community.php) =====
cpost() {
  local status
  status=$(curl -s -b "$JAR" -c "$JAR" -o "$TMP/body" -w '%{http_code}' -X POST -H "Content-Type: ${4:-application/json}" --data-binary "$3" "http://127.0.0.1:$PX/api/community.php")
  if [[ $status == "$2" ]]; then echo "ok    $1 ($status)"; else echo "FEHLER $1: erwartet $2, bekommen $status $(cat "$TMP/body")"; FAILS=$((FAILS+1)); fi
}
cget() { curl -s -b "$JAR" -o "$TMP/body" -w '%{http_code}' "http://127.0.0.1:$PX/api/community.php${1:-}"; }
CL='{"tags":[{"id":"t1","code":"shot","v":120,"team":"home","outcome":"on","players":{"home":7,"guest":null},"comment":"Spieler Heim 7"},{"id":"t2","code":"goalie","v":1,"team":"home","players":{"home":1,"guest":null}}],"lineups":{"9001":{"home":[7]}},"goalDesc":{"9001":{"origin":"fb:origin.transition"}}}'
JAR="$TMP/fremd"
cpost "Community ohne Anmeldung veröffentlichen" 401 "{\"action\":\"publish\",\"video\":\"lfIFpRsE55I\",\"game_id\":58668,\"data\":$CL}"
JAR="$TMP/trainer"
cpost "Community: nur JSON"                  415 "{\"action\":\"publish\"}" "text/plain"
cpost "Community: ohne veröffentlichten Sync" 409 "{\"action\":\"publish\",\"video\":\"aaaaaaaaaaa\",\"game_id\":58668,\"data\":$CL}"
cpost "Community veröffentlichen"            200 "{\"action\":\"publish\",\"video\":\"lfIFpRsE55I\",\"game_id\":58668,\"data\":$CL}"
CID=$(json "d['id']")
JAR="$TMP/fremd"
[[ $(cget "?video=lfIFpRsE55I") == 200 ]] && expect "Community lesen ohne Anmeldung, ohne Adresse" "len(d['layers']) == 1 and d['layers'][0]['tags'] == 1 and not d['layers'][0]['mine'] and 'example.org' not in json.dumps(d) and 'user_id' not in json.dumps(d)"
[[ $(cget "?id=$CID") == 200 ]] && expect "Community-Daten ohne Spieler, Kommentare, Aufstellungen" "d['data']['tags'] == [{'id': 't1', 'code': 'shot', 'v': 120, 'team': 'home', 'outcome': 'on'}] and 'lineups' not in d['data'] and d['data']['goalDesc'] == {'9001': {'origin': 'fb:origin.transition'}}"
[[ $(cget "?spiele=58668,1") == 200 ]] && expect "Community: beste Ebene je Spiel" "list(d['games']) == ['58668'] and d['games']['58668']['id'] == $CID"
[[ $(cget "?spiele=x") == 400 ]] && echo "ok    Community: ungültige Spiele (400)" || { echo "FEHLER Community ungültige Spiele"; FAILS=$((FAILS+1)); }
[[ $(cget "?eigene=1&video=lfIFpRsE55I") == 401 ]] && echo "ok    Community: eigene Ebene nur angemeldet" || { echo "FEHLER Community eigene ohne Anmeldung"; FAILS=$((FAILS+1)); }
BEFORE=$(mails)
cpost "Community melden ohne Anmeldung"      200 "{\"action\":\"report\",\"id\":$CID,\"version\":1,\"reason\":\"person\",\"text\":\"Enthält einen Namen\"}"
cpost "Community melden ohne Text"           400 "{\"action\":\"report\",\"id\":$CID,\"version\":1,\"reason\":\"person\",\"text\":\"\"}"
[[ $(mails) == $((BEFORE + 1)) ]] && echo "ok    Meldung geht per Mail an den Betreiber" || { echo "FEHLER keine Mail zur Meldung"; FAILS=$((FAILS+1)); }
JAR="$TMP/trainer"
[[ $(cget "?eigene=1&video=lfIFpRsE55I") == 200 ]] && expect "Community: eigene Ebene" "d['layer']['id'] == $CID and d['layer']['mine'] and not d['layer']['hidden']"
[[ $(cget "?eigene=1") == 200 ]] && expect "Community: alle eigenen Ebenen" "len(d['layers']) == 1 and d['layers'][0]['id'] == $CID and d['layers'][0]['video_id'] == 'lfIFpRsE55I'"
cpost "Community zurückziehen"               200 '{"action":"withdraw","video":"lfIFpRsE55I"}'
[[ $(cget "?id=$CID") == 404 ]] && echo "ok    Zurückgezogen: nicht mehr lesbar" || { echo "FEHLER Community nach Zurückziehen lesbar"; FAILS=$((FAILS+1)); }
CPL='{"id":"CommPlayl-01","name":"Überzahl","items":[{"id":"aaaaaaaa","g":58668,"v":"lfIFpRsE55I","s":10,"e":20,"code":"Tor BAL","labels":[["Spielstand","1:0"],["Spieler","#7 Spieler Heim 7"]],"note":"Spieler Heim 7"}]}'
cpost "Community-Playlist veröffentlichen"  200 "{\"action\":\"publish_playlist\",\"playlist_id\":\"CommPlayl-01\",\"data\":$CPL}"
CPID=$(json "d['id']")
[[ $(cget "?eigene_playlist=CommPlayl-01") == 200 ]] && expect "Community-Playlist: eigene Veröffentlichung" "d['playlist']['id'] == $CPID and d['playlist']['mine']"
JAR="$TMP/fremd"
cpost "Community-Playlist ohne Anmeldung"   401 "{\"action\":\"publish_playlist\",\"playlist_id\":\"CommPlayl-01\",\"data\":$CPL}"
[[ $(cget "?playlisten=1") == 200 ]] && expect "Community-Playlisten lesen ohne Anmeldung" "len(d['playlists']) == 1 and d['playlists'][0]['name'] == 'Überzahl' and not d['playlists'][0]['mine'] and 'example.org' not in json.dumps(d)"
[[ $(cget "?playlist=$CPID") == 200 ]] && expect "Community-Playlist ohne Notiz und Spieler" "d['data']['items'][0]['labels'] == [['Spielstand', '1:0']] and d['data']['items'][0]['note'] == '' and 'Spieler Heim' not in json.dumps(d, ensure_ascii=False)"
cpost "Community-Playlist melden"           200 "{\"action\":\"report\",\"kind\":\"playlist\",\"id\":$CPID,\"reason\":\"other\",\"text\":\"Test\"}"
JAR="$TMP/trainer"
cpost "Community-Playlist zurückziehen"     200 '{"action":"withdraw_playlist","playlist_id":"CommPlayl-01"}'
[[ $(cget "?playlist=$CPID") == 404 ]] && echo "ok    Community-Playlist zurückgezogen" || { echo "FEHLER Community-Playlist nach Zurückziehen lesbar"; FAILS=$((FAILS+1)); }


check "Budget erschöpft"           429 - "/api/game.php?id=556"
check "Budget erschöpft, Cache-Treffer geht trotzdem" 200 HIT "/api/game.php?id=58668"

echo
if (( FAILS )); then echo "$FAILS Test(s) fehlgeschlagen"; exit 1; fi
echo "Alle Tests bestanden"
