# SQL-Toolbelt für VS Code

**Ein Druck auf <kbd>Tab</kbd> schreibt `SELECT *` aus, ergänzt `INSERT INTO` um Spalten und Werte oder baut für `EXEC` einen typisierten Prozeduraufruf.** Zeige auf einen SQL-Objektnamen, um Definition, Abhängigkeiten, Schlüssel und Indizes direkt im Editor zu erkunden.

**Per Rechtsklick stehen sieben Skriptvarianten wie in SSMS bereit.** Erzeuge `DROP` und `CREATE` zusammen in einem Skript oder ein `UPDATE`, das jede Primärschlüsselspalte im `WHERE` berücksichtigt.

## Installieren

SQL-Toolbelt benötigt **VS Code Desktop ab 1.105** und die installierte Microsoft-Erweiterung **SQL Server (mssql)**. Sie stellt die Verbindung zu SQL Server bereit. [SQL Server (mssql) installieren](https://marketplace.visualstudio.com/items?itemName=ms-mssql.mssql)

| Microsoft-Erweiterung | Angabe |
| --- | --- |
| Identifier | `ms-mssql.mssql` |
| Getestete Version | `1.48.0` |
| Last Updated im Marketplace für 1.48.0 | 17. November 2026 · [Versionsverlauf](https://marketplace.visualstudio.com/items?itemName=ms-mssql.mssql&ssr=false#version-history) |

1. Lade im neuesten GitHub-Release unter **Assets** die Datei mit der Endung `.vsix` herunter. [Zum neuesten Release](https://github.com/PaddyBlanco/VSC-SQL-Toolbelt/releases/latest)
2. Öffne in VS Code die Erweiterungen mit **Strg+Umschalt+X**. Wähle im Menü **…** oben in der Seitenleiste **Aus VSIX installieren…** (englisch **Install from VSIX…**) und öffne die heruntergeladene Datei. Ein Doppelklick im Windows-Explorer kann den Installer für Visual Studio starten.
3. Verbinde einen SQL-Editor über MSSQL. Tab und Hover sind automatisch aktiv. Für ein Update installierst du die VSIX des neuen Releases auf demselben Weg.

## Vom Rechtsklick zum Tabellenskript

Klicke im **MSSQL-Objekt-Explorer** mit der rechten Maustaste auf eine Tabelle. Mit **Script Table as → CREATE To → New Query Editor Window** öffnest du ihre Definition in einem neuen SQL-Editor.

![Tabellen-Kontextmenü mit geöffnetem „Script Table as“, dem Untermenü „CREATE To“ und den vier Ausgabezielen](assets/script-table-as.png)

Über dasselbe Menü erzeugst du auch SELECT, INSERT, UPDATE, DELETE oder ein kombiniertes DROP und CREATE. **SELECT To** erzeugt eine Spaltenliste mit `TOP (1000)`. Als Ziel kannst du den Editor, eine Datei, die Zwischenablage oder einen Entwurf für einen SQL-Agent-Job wählen. Du entscheidest anschließend, ob du das Skript ausführst.

## Drei Abkürzungen mit Tab

Öffne einen SQL-Editor und verbinde ihn über MSSQL. Tab, Hover und Objektansicht starten automatisch und folgen beim Wechsel von Editor oder Datenbank der aktiven Verbindung. Beim ersten Zugriff fragt VS Code nach der MSSQL-Freigabe. Sobald der Hinweis am Cursor erscheint, ist die Ergänzung bereit. Die Demos verwenden eine fiktive Bibliotheksdatenbank.

### `SELECT *` → Spalten ausschreiben

Setz den Cursor direkt hinter `*` und drück <kbd>Tab</kbd>. Aus dem Sternchen werden hier `[Id]`, `[Titel]` und `[Seiten]`. Bei `SELECT b.*` bleiben die ergänzten Spalten mit dem Alias `b` qualifiziert.

Steht über der Abfrage eine eigene Zeile wie `USE [Archiv]`, verwenden Tab und Hover die Metadaten dieser Datenbank auf demselben Verbindungsprofil. Die Zeile funktioniert auch ohne Semikolon oder `GO`.

Bei `SELECT * FROM [Archiv].[dbo].[Buch]` lesen Tab und Hover die Spalten direkt aus `Archiv`. Der Datenbankname am Objekt hat Vorrang vor einem vorausgehenden `USE`. Das gilt auch für Tabellen in `INSERT INTO` und Prozeduren in `EXEC`.

![Animierte Demo. Tab ersetzt das Sternchen durch die drei Spalten von dbo.Buch. Die FROM-Zeile bleibt erhalten.](assets/select-tab.gif)

### `INSERT INTO` → Spalten und Werte ergänzen

Drück <kbd>Tab</kbd> direkt hinter `INSERT INTO dbo.Buch`. Du bekommst die Spaltenliste und einen passenden `VALUES`-Block. Im Beispiel erzeugt die Datenbank die ID selbst. Zum Ausfüllen bleiben Titel und Seitenzahl.

![Animierte Demo. Tab ergänzt Titel und Seiten sowie einen VALUES-Block mit einem Textplatzhalter und NULL.](assets/insert-tab.gif)

### `EXEC` → Prozedurparameter ergänzen

Drück <kbd>Tab</kbd> direkt hinter `EXEC [dbo].[LeseBestand]`. Das Toolkit deklariert die Variablen mit ihren SQL-Typen, setzt sie in den Aufruf ein und ergänzt für die drei `OUTPUT`-Parameter ein Ergebnis-`SELECT`. Fülle Buch-ID und Filiale aus, bevor du den Aufruf ausführst.

![Tab ergänzt den Aufruf von dbo.LeseBestand. Das abschließende SELECT gibt Bestand, entliehene und verfügbare Exemplare aus.](assets/exec-tab-output.gif)

## Objektdetails per Hover

Zeige im verbundenen SQL-Editor zum Beispiel auf `dbo.Buch` in `SELECT * FROM dbo.Buch`. Hat das Objekt eine Beschreibung, liest du sie direkt unter seinem Namen. Über **Details öffnen** gelangst du zu vier Tabs für die Tabelle, View, Prozedur oder T-SQL-Funktion.

Bei einer bereits angelegten Prozedur funktioniert das auch im Skriptkopf. Zeige zum Beispiel in `CREATE OR ALTER PROCEDURE [dbo].[LeseBestand]` auf `LeseBestand`, um die in der Datenbank gespeicherte Definition zu öffnen.

![Vom Tabellennamen über den Hover-Link zu Eigenschaften, Indexspalten, CREATE-Skript und eingehenden Abhängigkeiten von dbo.Buch.](assets/hover-tooltip-and-tab-menu.gif)

| Tab | Was du siehst |
| --- | --- |
| Dependencies | Statische ein- und ausgehende Referenzen sowie Fremdschlüssel, soweit deine Berechtigungen sie sichtbar machen |
| Create | Die MSSQL-Definition. Doppelklick oder **Im SQL-Editor öffnen** übernimmt sie in ein neues Abfragefenster |
| Keys / Indexes | Eine Zeile je Index. **Index key columns** zeigt die Schlüsselspalten in Reihenfolge mit ASC/DESC, **Included columns** die zusätzlichen Spalten. Bei Fremdschlüsseln erscheint das Ziel. |
| Properties | Name, Typ, Schema, Datenbank, Server und eine mehrzeilig bearbeitbare Objektbeschreibung. Bei Tabellen auch Identity-Spalte, Indexierbarkeit, Lock Escalation und Datenspeicher |

Unter **Properties** schreibt **Speichern** die Beschreibung als `MS_Description` beim angezeigten Objekt in SQL Server. Dazu verwendet das Toolkit das ursprüngliche Verbindungsprofil, die Zieldatenbank und die Rechte deiner Anmeldung. **Abbrechen** verwirft den Entwurf. Ein leeres Feld speichern leert die Beschreibung.

Das CREATE-Skript erscheint automatisch im neuen Editor, sobald MSSQL das ursprüngliche Profil und die Zieldatenbank meldet. Das gilt auch bei verzögertem Verbindungsaufbau. Ist die automatische Verbindung deaktiviert oder eine andere Verbindung aktiv, wähle im neuen SQL-Editor über MSSQL das ursprüngliche Profil und die Zieldatenbank.

## Aus dem Quellcode entwickeln

Zum Bauen und Testen des Quellcodes brauchst du zusätzlich **Node.js ab 22** mit npm.

```sh
git clone https://github.com/PaddyBlanco/VSC-SQL-Toolbelt.git
cd VSC-SQL-Toolbelt
npm ci --ignore-scripts
npm test
code .
```

Starte mit **F5** die Konfiguration **SQL Developer Toolkit lokal testen**.

## Mitwirken

Beschreibe im Issue den Aufruf, das erwartete Ergebnis und deine Versionen. Verwende für Screenshots und SQL-Beispiele eine fiktive Datenbank. Generierte Skripte können echte Objektdefinitionen enthalten. Für Pull Requests bitte `npm test` ausführen und das Ergebnis angeben.

[Issue öffnen](https://github.com/PaddyBlanco/VSC-SQL-Toolbelt/issues) · [Sicherheitslücke privat melden](https://github.com/PaddyBlanco/VSC-SQL-Toolbelt/security/advisories/new) · [Sicherheitsrichtlinie](SECURITY.md) · [MIT-Lizenz](LICENSE)
