# Änderungen

## 0.1.8

### Datenbankstatus und Query Store

- Öffne den **Datenbankstatus** per Rechtsklick auf eine Datenbank im MSSQL-Objekt-Explorer oder über die Befehlspalette.
- In der **Übersicht** führen dich die Kennzahlen direkt zu auffälligen Abfragen, Regressionen und Indexvorschlägen. Die Backup-Prüfung bewertet ausschließlich Vollbackups. Log-Backups beeinflussen weder Findings noch Ampel.
- Unter **Top Queries** vergleichst du Abfragen nach Dauer, CPU, logischen Lesezugriffen oder Ausführungen. Ein Klick öffnet den SQL-Text und den Laufzeitverlauf je Ausführungsplan.
- Unter **Probleme** findest du auch blockierte Sitzungen und lange Transaktionen. Indexvorschläge kannst du als SQL-Skript öffnen und mit vorhandenen Indizes vergleichen.
- Das Kopiersymbol oben rechts im **Query-Detail** und **Problem-Kontext kopieren** im Tab **Probleme** übernehmen bereits geladene Daten als Markdown in die Zwischenablage. Dabei erfolgen keine weiteren SQL-Abfragen und keine automatische Übermittlung an einen AI-Agenten.

### Weitere Änderungen seit dem GitHub-Release 0.1.5

- Tab und Hover berücksichtigen den Datenbanknamen am Objekt auch nach einem `USE` für eine andere Datenbank.
- Im Kopf eines `CREATE OR ALTER PROCEDURE`-Skripts öffnet Hover die gespeicherte Definition einer vorhandenen Prozedur.
