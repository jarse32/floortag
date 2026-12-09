#!/usr/bin/env zsh
#
# Lädt einzelne Dateien aus web/ nach tag.floorballdashboard.app (All-Inkl, per SSH).
# Muster: scripts/deploy-server.sh im Repo FloorballDashboard-iOS (gleicher Server, gleicher Deploy-Key).
#
# Aufruf (im Repo-Wurzelverzeichnis):
#   zsh scripts/deploy.sh [--dry-run] <web/datei> [<web/datei> ...]
#   zsh scripts/deploy.sh --rollback <web/datei>
#
# Beispiel:
#   zsh scripts/deploy.sh --dry-run web/api/status.php web/api/lib/db.php
#
# Regeln (bewusst eng):
# - Nur ausdrücklich genannte Dateien, KEIN Ordner-Sync, KEIN Löschen. Auf dem Server liegen config.php,
#   Cache und veröffentlichte Syncs (api/data/), die nie überschrieben oder entfernt werden dürfen.
# - Gesperrt: config.php, api/data/, api/cache/, .env*, .htpasswd, *.zip, *.bak*.
# - Vor dem Upload: php -l lokal, Diff gegen die Live-Fassung. Jeder Deploy nur nach Rückfrage, vorher --dry-run.
# - Vor dem Überschreiben: Sicherung in REMOTE_BACKUP_DIR (außerhalb des Webroots, Name ohne .php,
#   weil All-Inkl auch „x.php.bak-…“ als PHP ausführt); --rollback stellt die jüngste wieder her.
# - Upload erst als Temp-Datei (ebenfalls außerhalb), dann per mv. Fehlende Unterordner werden angelegt.
#
# Zugang: Deploy-Key ~/.ssh/floorball_deploy_ed25519 (einzeln widerrufbar auf dem Server).

set -euo pipefail

SSH_USER="ssh-v099971"
SSH_HOST="v099971.kasserver.com"
SSH_KEY="$HOME/.ssh/floorball_deploy_ed25519"
REMOTE_ROOT="/www/htdocs/v099971/tag.floorballdashboard.app"   # entspricht web/
REMOTE_BACKUP_DIR="/www/htdocs/v099971/_deploy-backups"

REPO_ROOT="${0:A:h:h}"
SSH_OPTS=(-i "$SSH_KEY" -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=10)

die() { print -u2 "FEHLER: $*"; exit 1; }
remote() { ssh "${SSH_OPTS[@]}" "$SSH_USER@$SSH_HOST" "$@"; }

# Repo-relativen Pfad prüfen und Zielpfad auf dem Server ausgeben
target_for() {
  local rel="${1#./}"
  [[ "$rel" == web/* ]] || die "$rel liegt nicht unter web/"
  [[ "$rel" != *..* ]] || die "$rel: '..' nicht erlaubt"
  local sub="${rel#web/}" name="${rel:t}"
  case "$sub" in
    api/data/*|api/cache/*) die "$rel ist gesperrt (Laufzeitdaten des Servers)" ;;
  esac
  case "$name" in
    config.php|.env*|.htpasswd|*.zip|*.bak*) die "$rel ist gesperrt (Geheimnisse werden nie deployt)" ;;
  esac
  print -- "$REMOTE_ROOT/$sub"
}

# „web/api/lib/db.php“ → „floortag__api__lib__db_php“ (kein „.php“ im Namen)
backup_name() {
  local rel="${1#./}"; rel="${rel#web/}"; rel="${rel//\//__}"
  print -- "floortag__${rel//./_}"
}

ensure_backup_dir() {
  remote "mkdir -p '$REMOTE_BACKUP_DIR' && chmod 700 '$REMOTE_BACKUP_DIR' && \
    { [ -f '$REMOTE_BACKUP_DIR/.htaccess' ] || echo 'Require all denied' > '$REMOTE_BACKUP_DIR/.htaccess'; }"
}

deploy_file() {
  local rel="$1" dry="$2"
  local local_path="$REPO_ROOT/${rel#./}"
  [[ -f "$local_path" ]] || die "$rel existiert lokal nicht"
  local target; target="$(target_for "$rel")"
  [[ "$local_path" != *.php ]] || php -l "$local_path" >/dev/null || die "$rel: PHP-Syntaxfehler"

  print "── $rel -> $target"
  local live; live="$(mktemp -t deploy-live)"
  # Exit 3 = Datei fehlt auf dem Server; jeder andere Fehler (z. B. keine Verbindung) bricht ab
  local rc=0
  remote "if test -f '$target'; then cat '$target'; else exit 3; fi" > "$live" 2>/dev/null || rc=$?
  if [[ $rc == 0 ]]; then
    if diff -q "$live" "$local_path" >/dev/null; then
      print "   unverändert, nichts zu tun"; rm -f "$live"; return 0
    fi
    diff -u --label "live" --label "lokal" "$live" "$local_path" | head -200 || true
  elif [[ $rc == 3 ]]; then
    print "   neu auf dem Server"
  else
    rm -f "$live"; die "Live-Fassung von $rel nicht lesbar (Fehler $rc). Verbindung zum Server prüfen."
  fi
  rm -f "$live"

  if [[ "$dry" == 1 ]]; then print "   (Probelauf, nichts hochgeladen)"; return 0; fi

  local ts; ts="$(date +%Y%m%d-%H%M%S)"
  local bname; bname="$(backup_name "$rel")"
  local tmp="$REMOTE_BACKUP_DIR/upload-floortag-$ts.tmp"
  ensure_backup_dir
  remote "mkdir -p '${target:h}'"
  local had_live=0
  if remote "test -f '$target'"; then
    remote "cp -p '$target' '$REMOTE_BACKUP_DIR/$bname.$ts'"; had_live=1
  fi
  scp -q "${SSH_OPTS[@]}" "$local_path" "$SSH_USER@$SSH_HOST:$tmp"
  remote "mv '$tmp' '$target' && chmod 644 '$target'"
  if [[ $had_live == 1 ]]; then print "   hochgeladen (Sicherung: $bname.$ts)"
  else print "   hochgeladen (neu, keine Sicherung nötig)"; fi
}

rollback_file() {
  local target; target="$(target_for "$1")"
  local bname; bname="$(backup_name "$1")"
  local latest; latest="$(remote "ls -1t '$REMOTE_BACKUP_DIR/$bname'.* 2>/dev/null | head -1")"
  [[ -n "$latest" ]] || die "keine Sicherung für $target gefunden"
  remote "cp -p '$latest' '$target'"
  print "zurückgesetzt: $target <- ${latest:t}"
}

[[ $# -ge 1 ]] || die "Aufruf: deploy.sh [--dry-run] <web/datei>... | --rollback <web/datei>"
[[ -f "$SSH_KEY" ]] || die "Deploy-Key fehlt: $SSH_KEY"

case "$1" in
  --rollback)
    [[ $# -eq 2 ]] || die "--rollback braucht genau eine Datei"
    rollback_file "$2" ;;
  *)
    dry=0
    if [[ "$1" == "--dry-run" ]]; then dry=1; shift; fi
    [[ $# -ge 1 ]] || die "keine Datei angegeben"
    for f in "$@"; do target_for "$f" >/dev/null; done  # erst alle prüfen, dann laden
    remote true 2>/dev/null || die "Keine SSH-Verbindung zu $SSH_HOST. Blockiert das Netz Port 22?"
    for f in "$@"; do deploy_file "$f" "$dry"; done ;;
esac
