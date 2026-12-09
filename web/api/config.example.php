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

// Mailversand für die Anmeldung (Postfach im KAS). Port 465 = SSL, 587 = STARTTLS.
// Lokal alternativ FT_SMTP_HOST, FT_SMTP_PORT, FT_SMTP_USER, FT_SMTP_PASS, FT_MAIL_FROM, FT_BASE_URL.
define('FLOORTAG_SMTP_HOST', '');          // z. B. w0xxxxxx.kasserver.com
define('FLOORTAG_SMTP_PORT', 465);
define('FLOORTAG_SMTP_USER', '');          // z. B. noreply@floorballdashboard.app
define('FLOORTAG_SMTP_PASS', '');
define('FLOORTAG_MAIL_FROM', '');          // Absender, meist gleich dem Benutzer
define('FLOORTAG_REPORT_TO', '');          // Empfänger der Meldungen zu Community-Tags; leer = FLOORTAG_MAIL_FROM
define('FLOORTAG_BASE_URL', 'https://tag.floorballdashboard.app'); // Ziel der Links in den Mails
