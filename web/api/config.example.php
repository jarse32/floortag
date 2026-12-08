<?php
// Vorlage für api/config.php auf dem Hosting – NIE mit echtem Key ins Repo.
// config.php ist per .gitignore ausgeschlossen und per .htaccess gesperrt.
// Lokal kann der Key stattdessen als Umgebungsvariable SM_KEY gesetzt werden.
define('SAISONMANAGER_API_KEY', '');

// Datenbank für Etappe 4 (MariaDB bei All-Inkl). Name und Benutzer vergibt das KAS (z. B. d0xxxxxx),
// Host ist bei All-Inkl localhost. Lokal alternativ Umgebungsvariablen FT_DB_HOST, FT_DB_NAME, FT_DB_USER, FT_DB_PASS.
define('FLOORTAG_DB_HOST', 'localhost');
define('FLOORTAG_DB_NAME', '');
define('FLOORTAG_DB_USER', '');
define('FLOORTAG_DB_PASS', '');
