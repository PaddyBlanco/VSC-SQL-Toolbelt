const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const vm = require("node:vm");
const { format } = require("sql-formatter");
const { rangeFor, sqlTime } = require("../out/datenbankstatus/zeitraum");
const qs = require("../out/datenbankstatus/queryStore");
const { nameLiteral } = require("../out/mssql/columns");
const { missingIndexes, createIndexScript, indexName, uniqueIndexes } = require("../out/datenbankstatus/plan");
const health = require("../out/datenbankstatus/health");
const sections = require("../out/datenbankstatus/sections");
const { statusPage } = require("../out/datenbankstatus/page");
const { explorerDatabase } = require("../out/mssql/explorerTable");

test("Zeitraum: Heute und Gestern beginnen um lokale Mitternacht, ungültige Angaben werden abgelehnt", () => {
    const now = new Date(2026, 2, 15, 10, 30);
    assert.deepEqual(rangeFor("today", now), { from: new Date(2026, 2, 15), to: now });
    assert.deepEqual(rangeFor("yesterday", now), { from: new Date(2026, 2, 14), to: new Date(2026, 2, 15) });
    assert.equal(rangeFor("30m", now).from.getTime(), now.getTime() - 30 * 60_000);
    assert.deepEqual(rangeFor("custom", now, { from: "2026-03-01T08:00", to: "2026-03-01T09:00" }),
        { from: new Date(2026, 2, 1, 8), to: new Date(2026, 2, 1, 9) });
    for (const [preset, custom] of [["custom", { from: "2026-03-01T09:00", to: "2026-03-01T08:00" }],
        ["custom", { from: "2026-03-01T08:00'--", to: "2026-03-01T09:00" }], ["2h"], [undefined]]) {
        assert.throws(() => rangeFor(preset, now, custom), /Zeitraum ungültig/);
    }
    assert.equal(sqlTime(new Date(Date.UTC(2026, 0, 2, 3, 4, 5, 6))), "CAST(N'2026-01-02 03:04:05.006 +00:00' AS datetimeoffset(3))");
});

test("Query-IDs und Metriken gelangen nur geprüft ins SQL", () => {
    assert.equal(qs.queryId(42), "42");
    for (const bad of ["0", "1;DROP TABLE x", "9223372036854775808", " 1", 1.5, null]) assert.throws(() => qs.queryId(bad), /Ungültige/);
    assert.match(qs.queryInfoSql("17"), /q\.query_id=17$/);
    assert.throws(() => qs.topQueriesSql(rangeFor("1h", new Date()), "dur; DROP"), /Unbekannte Metrik/);
    assert.match(qs.topQueriesSql(rangeFor("1h", new Date()), "executions"), /ORDER BY x\.execs DESC$/);
});

test("lange Texte werden aus gerahmten Stücken ohne Verlust zusammengesetzt", () => {
    assert.equal(qs.joinChunks([["|  SELECT 1 |"], ["|\nFROM t  |"]]), "  SELECT 1 \nFROM t  ");
    assert.throws(() => qs.joinChunks([["SELECT 1"]]), /nicht vollständig/);
});

test("Indexvorschläge aus dem Plan werden dekodiert, zusammengefasst und als Skript ausgegeben", () => {
    const xml = `<MissingIndexes><MissingIndexGroup Impact="41.5"><MissingIndex Database="[Demo]" Schema="[dbo]" Table="[Auf&amp;trag]">
<ColumnGroup Usage="EQUALITY"><Column Name="[Kunde]" ColumnId="2" /></ColumnGroup>
<ColumnGroup Usage="INEQUALITY"><Column Name="[Datum]]x]" ColumnId="3"></Column></ColumnGroup>
<ColumnGroup Usage="INCLUDE"><Column Name="[Betrag]" ColumnId="4" /></ColumnGroup></MissingIndex></MissingIndexGroup>
<MissingIndexGroup Impact="90"><MissingIndex Database="[Demo]" Schema="[dbo]" Table="[Auf&amp;trag]">
<ColumnGroup Usage="EQUALITY"><Column Name="[Kunde]" /></ColumnGroup>
<ColumnGroup Usage="INEQUALITY"><Column Name="[Datum]]x]" /></ColumnGroup>
<ColumnGroup Usage="INCLUDE"><Column Name="[Betrag]" /></ColumnGroup></MissingIndex></MissingIndexGroup>
<MissingIndexGroup Impact="10"><MissingIndex Database="[Demo]" Schema="dbo" Table="[X]"><ColumnGroup Usage="EQUALITY"><Column Name="[A]" /></ColumnGroup></MissingIndex></MissingIndexGroup></MissingIndexes>`;
    const found = missingIndexes(xml);
    assert.equal(found.length, 2, "unquoted schema names are ignored");
    const [index] = uniqueIndexes(found);
    assert.equal(uniqueIndexes(found).length, 1);
    assert.deepEqual(index, { impact: 90, database: "Demo", table: "[dbo].[Auf&trag]", equality: ["[Kunde]"], inequality: ["[Datum]]x]"], include: ["[Betrag]"] });
    assert.equal(createIndexScript(index, "Hinweis"), "-- Hinweis\nCREATE NONCLUSTERED INDEX [IX_Auf_trag_Kunde_Datum_x]\n    ON [Demo].[dbo].[Auf&trag] ([Kunde], [Datum]]x])\n    INCLUDE ([Betrag]);");
    assert.equal(indexName("[s].[t]", ["[" + "a".repeat(200) + "]"]).length, 130);
    assert.deepEqual(health.dmvIndex(["[dbo].[T]", "[A], [B]]c]", "", "[D]", "5", "88.5"]),
        { impact: 88.5, table: "[dbo].[T]", equality: ["[A]", "[B]]c]"], inequality: [], include: ["[D]"] });
});

test("unvollständige oder unquotierte DMV-Indexvorschläge können nicht ausgeführt werden", () => {
    for (const [table, keys, include] of [["[dbo].[T]; SELECT 1", "[A]", ""],
        ["[AndereDB].[dbo].[T]", "[A]", ""], ["[dbo].[T]", "[A], [B", ""],
        ["[dbo].[T]", "[A]", "[B] (C)"], ["[dbo].[T]", "", "[B]"]]) {
        assert.throws(() => health.dmvIndex([table, keys, "", include, "5", "88.5"]), /Ungültiger Indexvorschlag/);
    }
});

test("Die Übersicht bewertet ausschließlich Vollbackups", () => {
    assert.match(health.backupSql, /type='D'/);
    assert.doesNotMatch(health.backupSql, /'L'|recovery_model/i);
    const backups = (...row) => health.evaluateBackups([row]);
    const current = backups("1440", "30", "1440", "1440");
    assert.deepEqual(current.map(f => f.severity), ["ok"]);
    assert.match(current[0].finding, /Vollbackup.*Intervall täglich/);
    assert.equal(backups("1441", "30", "1440", "1440")[0].severity, "critical");
    assert.equal(backups("", "0", "", "")[0].severity, "critical");
    assert.equal(backups("2000", "2", "2880", "2880")[0].severity, "info");
    assert.equal(backups("2000", "10", "2880", "2880")[0].severity, "ok");
    assert.deepEqual(health.evaluateBackups([]), [health.unavailable("Backup")]);
});

test("Findings folgen den dokumentierten Schwellen", () => {
    const severity = findings => findings.map(f => f.severity);
    assert.deepEqual(severity(health.evaluateDatabase([["SUSPECT", "1", "0", "1", "1"]])), ["critical", "warning"]);
    assert.doesNotMatch(health.databaseSql, /page_verify/i);
    for (const [used, expected] of [["9499", "ok"], ["9500", "warning"], ["9999", "warning"], ["10000", "critical"]]) {
        assert.deepEqual(severity(health.evaluateQueryStore([["READ_WRITE", "READ_WRITE", used, "10000", "60"]])), [expected]);
    }
    assert.deepEqual(severity(health.evaluateQueryStore([["READ_ONLY", "READ_WRITE", "99", "100", "60", "65536"]])), ["critical", "warning"]);
    assert.deepEqual(severity(health.evaluateQueryStore([["READ_ONLY", "READ_WRITE", "10", "100", "60", "1"]])), ["warning"]);
    assert.deepEqual(severity(health.evaluateQueryStore([["READ_ONLY", "READ_WRITE", "100", "100", "60", "0"]])), ["critical", "critical"]);
    assert.deepEqual(severity(health.evaluateStorage([["10", "100", "", "80.5", "NOTHING"]])), ["warning"]);
    assert.deepEqual(severity(health.evaluateStorage([["200", "100", "log", "95", "LOG_BACKUP"]])), ["warning", "warning", "warning"]);
    assert.deepEqual(severity(health.evaluateBlocking([["Blockiert", "60", "55", "61"], ["Offene Transaktion", "55", "0", "700"]])), ["warning", "warning"]);
    assert.deepEqual(severity(health.evaluateBlocking([["Blockiert", "60", "55", "10"]])), ["ok"]);
    assert.deepEqual(severity(health.evaluateWaits([["CPU", "70"], ["Lock", "30"]])), ["warning"]);
    assert.deepEqual(severity(health.evaluateWaits([["CPU", "80"], ["Lock", "20"]])), ["ok"]);
    const regression = ratio => health.evaluateRegressions([["1", "", "", "5", "1", "5", "2", String(ratio), "", "1", "1"]])[0].severity;
    assert.deepEqual([regression(2), regression(2.5), regression(6)], ["warning", "warning", "warning"]);
    assert.deepEqual(severity(health.evaluateMissingIndexes([["[dbo].[T]", "", "", "", "1000", "80.1", "", "", "1"]])), ["warning"]);
    assert.equal(health.worst([{ severity: "info" }, { severity: "warning" }]), "warning");
    assert.equal(health.worst([{ severity: "info" }]), "warning");
    assert.equal(health.worst([]), "ok");
});

test("die Übersicht ignoriert die CHECKDB-Historie, warnt aber vor verdächtigen Seiten", async () => {
    const range = rangeFor("1h", new Date());
    const queries = [];
    const run = suspectPages => async sql => {
        queries.push(sql);
        if (sql === health.databaseSql) return [["ONLINE", "0", "0", "1", "1"]];
        if (sql === health.queryStoreSql) return [["READ_WRITE", "READ_WRITE", "10", "100", "60"]];
        if (sql === health.backupSql) return [["100", "10", "1440", "1440"]];
        if (sql === health.storageSql) return [["10", "100", "", "20", "NOTHING"]];
        if (sql === health.suspectPagesSql) return [[suspectPages]];
        if (sql === qs.topQueriesSql(range, "duration")) return [["1", "", "|SELECT 1|", "12"]];
        return [];
    };
    const healthy = await sections.overview(run("0"), range);
    assert.ok(queries.every(sql => !/LastGoodCheckDbTime|\bDBCC\s+CHECKDB\b/i.test(sql)));
    assert.equal(healthy.severity, "ok");
    assert.deepEqual(healthy.findings.filter(f => f.area === "Backup").map(f => f.finding.split(":")[0]), ["Vollbackup"]);
    assert.deepEqual(healthy.topQueries.rows.rows, [["1", "", "SELECT 1", "12"]]);
    assert.deepEqual(healthy.findings.filter(f => f.area === "Integrität").map(f => f.finding), ["Keine Suspect Pages."]);

    const damaged = await sections.overview(run("1"), range);
    assert.equal(damaged.severity, "critical");
    assert.match(damaged.findings[0].finding, /suspect_pages/);
});

test("eine fehlgeschlagene Prüfung wird zum Info-Finding, ohne Query Store bleiben die Health-Prüfungen", async () => {
    const run = async sql => {
        if (sql === health.blockingSql) throw new Error("VIEW SERVER STATE");
        if (sql === health.queryStoreSql) return [["OFF", "OFF", "0", "100", "60"]];
        if (sql === health.backupSql) return [["100", "10", "1440", "1440"]];
        if (/sys\.query_store_runtime|sys\.query_store_wait/.test(sql)) throw new Error("Query Store darf nicht abgefragt werden");
        return [];
    };
    const result = await sections.overview(run, rangeFor("1h", new Date()));
    assert.equal(result.queryStore.message, "Query Store ist für diese Datenbank nicht aktiv.");
    assert.deepEqual(result.counts, { regressions: undefined, indexes: 0, queries: undefined });
    assert.equal(result.severity, "warning");
    assert.equal(result.findings[0].severity, "warning");
    assert.ok(result.findings.some(f => f.area === "Blocking" && f.severity === "info" && f.finding === "Nicht prüfbar."));
    await assert.rejects(sections.top(run, rangeFor("1h", new Date()), "cpu"), /nicht aktiv/);
    await assert.rejects(sections.detail(run, rangeFor("1h", new Date()), "5 OR 1=1", () => ""), /Ungültige/);
});

test("Übersicht zählt alle Regressionen und starken Indexvorschläge sowie auffällige Queries", async () => {
    const range = rangeFor("1h", new Date());
    const top = qs.topQueriesSql(range, "duration");
    const regressions = qs.regressionsSql(range);
    assert.match(top, /SUM\(x\.dur\) OVER \(\)/);
    assert.match(regressions, /COUNT\(\*\) OVER \(\)/);
    const run = async sql => {
        if (sql === health.queryStoreSql) return [["READ_WRITE", "READ_WRITE", "10", "100", "60"]];
        if (sql === health.missingIndexSql) return [["[dbo].[X]", "", "", "", "1000", "83", "100", "1", "28"]];
        if (sql === regressions) return [["1", "", "", "5", "1", "5", "2", "2", "50", "1", "31"]];
        if (sql === top) return ["1", "0"].map((flag, id) => [String(id + 1), "", "|SELECT 1|", ...Array(8).fill("1"), flag]);
        return [];
    };
    const overview = await sections.overview(run, range);
    assert.deepEqual(overview.counts, { regressions: 31, indexes: 28, queries: 1 });
    assert.equal(overview.severity, "warning");
    for (const [area, count] of [["Regression", "31"], ["Indizes", "28"], ["Top Queries", "1"]]) {
        assert.ok(overview.findings.some(f => f.area === area && f.severity === "warning" && f.finding.startsWith(`${count} `)));
    }
});

test("die Seite lädt Skripte nur mit Nonce und maskiert den Titel", () => {
    const html = statusPage({ nonce: "abc", cspSource: "vscode-resource:", chart: "vscode-resource:/chart.js",
        formatter: "vscode-resource:/sql-formatter.js", title: "<Demo & Co>" });
    assert.match(html, /script-src 'nonce-abc' vscode-resource:;/);
    assert.match(html, /<h1>&#60;Demo &#38; Co&#62;<\/h1>/);
    for (const tag of html.match(/<script[^>]*>/g)) assert.match(tag, /nonce="abc"/);
    assert.doesNotMatch(html, /innerHTML|\son\w+="/);
});

test("Top Queries behält SQL-Zeilenumbrüche und listet nur aufgelöste direkte Objekte", async () => {
    const sql = `WITH Aktuell(Id) AS (SELECT Id FROM Buch)
SELECT dbo.Preis(a.Id), '<x>FROM dbo.Nicht</x>'
FROM Aktuell a JOIN dbo.Lager l ON l.Id=a.Id, dbo.Archiv ar
/* JOIN dbo.Kommentar c ON c.Id=l.Id */
; EXEC @res = dbo.Neu; INSERT dbo.Ziel (Id) SELECT 1;`;
    const range = rangeFor("1h", new Date());
    let lookups = 0;
    const run = async statement => {
        if (statement === health.queryStoreSql) return [["READ_WRITE", "READ_WRITE", "10", "100", "60"]];
        if (statement === qs.topQueriesSql(range, "duration")) return [["1", "[dbo].[Lager]", `|${sql}|`, "12"]];
        lookups++;
        const names = ["Buch", "Preis", "Lager", "Archiv", "Neu", "Ziel"];
        const matches = [...statement.matchAll(/\((\d+),'(table|procedure|function)',.*?,CONVERT\(nvarchar\(128\), (0x[\da-f]+)\),NULL\)/g)];
        assert.deepEqual(matches.map(match => match[3]), names.map(name => nameLiteral(name).match(/0x[\da-f]+/)[0]));
        assert.deepEqual(matches.map(match => match[2]), ["table", "function", "table", "table", "procedure", "table"]);
        return matches.filter((_, i) => names[i] !== "Archiv").map(([_, id], _i) => [`${id}`, `[dbo].[${names[Number(id)]}]`]);
    };
    const result = await sections.top(run, range, "duration");
    assert.equal(lookups, 1, "ein gemeinsamer Katalog-Lookup");
    assert.deepEqual(result.rows[0], ["1", "[dbo].[Lager]", sql, "12"]);
    assert.deepEqual(result.objects.rows["1"], [
        { name: "[dbo].[Buch]", kind: "table" }, { name: "[dbo].[Preis]", kind: "function" },
        { name: "[dbo].[Neu]", kind: "procedure" }, { name: "[dbo].[Ziel]", kind: "table" }
    ]);
});

function statusWebview(Chart, postMessage = () => {}) {
    class Element {
        constructor(tag) { this.tag = tag; this.children = []; this.style = {}; }
        append(...children) { this.children.push(...children); }
        replaceChildren(...children) { this.children = children; }
        querySelector() { return new Element("div"); }
        createTHead() { const head = new Element("thead"); this.append(head); return head; }
        createTBody() { const body = new Element("tbody"); this.append(body); return body; }
        insertRow() { const row = new Element("tr"); this.append(row); return row; }
        insertCell() { const cell = new Element("td"); this.append(cell); return cell; }
        setAttribute(name, value) { this[name] = value; }
        removeAttribute(name) { delete this[name]; }
        getBoundingClientRect() { return { top: 20, bottom: 32, left: 40 }; }
    }
    const tooltip = new Element("div");
    Object.assign(tooltip, { id: "sql-tooltip", offsetHeight: 100, offsetWidth: 300 });
    const context = vm.createContext({
        acquireVsCodeApi: () => ({ postMessage }), sqlFormatter: { format }, clearTimeout, setTimeout,
        Chart, Node: Element, getComputedStyle: () => ({ getPropertyValue: () => "" }),
        window: { addEventListener() {}, innerHeight: 600, innerWidth: 800 },
        document: { getElementById: id => id === tooltip.id ? tooltip : new Element("div"),
            createElement: tag => new Element(tag), querySelectorAll: () => [] }
    });
    const html = statusPage({ nonce: "abc", cspSource: "vscode-resource:", chart: "chart.js", formatter: "formatter.js", title: "Demo" });
    vm.runInContext(html.match(/<script nonce="abc">([\s\S]*?)<\/script>/)[1], context);
    return { context, tooltip, body: new Element("div") };
}

test("Objektzelle, SQL-Textspalte und Tooltip nutzen Farbpunkte und sichere Textknoten", () => {
    const { context, tooltip } = statusWebview();
    const kpi = vm.runInContext("kpiValue", context);
    for (const [value, symbol, color] of [[0, "✓", "kpi-clear"], [3, "!", "kpi-attention"]]) {
        const [mark, count] = kpi(value).children;
        assert.equal(mark.textContent, symbol);
        assert.equal(mark.className, `kpi-mark ${color}`);
        assert.equal(count, String(value));
    }
    const unavailable = kpi(undefined);
    assert.equal(unavailable.textContent, "—");
    assert.deepEqual(unavailable.children, []);
    const cell = vm.runInContext("objectCell", context)(["1", "[dbo].[Haupt]"], { rows: { 1: [
        { name: "[dbo].[Buch]", kind: "table" }, { name: "[dbo].[Preis]", kind: "function" }, { name: "[dbo].[Laden]", kind: "procedure" }
    ] } });
    assert.equal(cell.children[0].tag, "strong");
    assert.deepEqual(cell.children.slice(1, 3).map(node => node.children[0].className),
        ["object-dot object-table", "object-dot object-function"]);
    const more = cell.children[3];
    assert.equal(more.tag, "details");
    assert.equal(more.children[0].textContent, "+1 weitere");
    assert.equal(more.children[1].children[0].className, "object-dot object-procedure");
    const metricColumn = vm.runInContext("metricColumn", context);
    const duration = metricColumn([["1000"], ["4000"]], "Dauer", 0, { divisor: 1000, digits: 1 }).render(["1000"]);
    assert.equal(duration.children[0], "1,0");
    assert.equal(duration.children[1].value / duration.children[1].max, .25);
    const impact = metricColumn([["80"]], "Impact", 0, { max: 100 }).render(["80"]);
    assert.equal(impact.children[1].value / impact.children[1].max, .8);
    const preview = vm.runInContext("sqlPreview", context);
    const target = preview("select '<img>' -- Kommentar\nfrom dbo.Buch", 3000);
    const inlineTokens = target.children.filter(child => child.className);
    assert.deepEqual(inlineTokens.map(node => [node.className, node.textContent]), [
        ["syntax-keyword", "select"], ["syntax-string", "'<img>'"],
        ["syntax-comment", "-- Kommentar"], ["syntax-keyword", "from"]
    ]);
    assert.equal(preview("SELECT " + "a".repeat(200), 3000).children.at(-1), "…");
    target.onfocus();
    assert.equal(tooltip.hidden, false);
    const code = tooltip.children.at(-1);
    assert.equal(code.tag, "pre");
    assert.ok(code.children.some(node => node.className === "syntax-keyword" && node.textContent === "SELECT"));
    assert.ok(code.children.some(node => node.className === "syntax-string" && node.textContent === "'<img>'"));
    assert.ok(code.children.includes("\n  "), "Formatter fügt Zeilenumbrüche und Einrückung hinzu");
});

test("Fehlende Indizes erklären Score und alle fachlichen Spalten im Tooltip", () => {
    const { context, body } = statusWebview();
    vm.runInContext("renderProblems", context)(body, {
        regressions: { rows: [] }, unused: { rows: [] }, blocking: { rows: [] },
        missing: { rows: [["[dbo].[Buch]", "[Id]", "", "[Titel]", "1500", "80", "1200000", "1", "script"]] }
    });
    assert.equal(body.children[0].textContent, "Problem-Kontext kopieren");
    const wrapper = body.children.find(node => node.className === "scroll");
    const headers = wrapper.children[0].children[0].children[0].children;
    const byLabel = Object.fromEntries(headers.map(header => [header.textContent, header]));
    for (const label of ["Equality", "Inequality", "Include", "Seeks + Scans", "Impact (%)", "Vorschläge Tabelle"]) {
        assert.ok(byLabel[label].title, label);
    }
    assert.match(byLabel.Score.title, /avg_total_user_cost.*Impact \(0–100\).*Seeks \+ Scans/);
    assert.match(byLabel.Score.title, /keine Zeitangabe/);
    assert.equal(byLabel.Aktionen.title, undefined);
});

test("Top-Query-Charts zeigen alle Kennzahlen, die Tabelle bleibt im Tab Top Queries", () => {
    const charts = [];
    class Chart {
        static defaults = { font: {} };
        constructor(_canvas, config) { charts.push(config); }
    }
    const { context, body } = statusWebview(Chart);
    const top = { rows: [
        ["17", "", "SELECT 17", "5", "12345.6", "2469.12", "5432.1", "500.7", "42001", "2", "1", "1"],
        ["42", "[dbo].[Laden]", "EXEC dbo.Laden", "15", "0.1", "0.01", "0.1", "0.1", "50", "1", "0", "0"]
    ], interval: 60 };
    vm.runInContext("renderTop", context)(body, top, "top", "cpu");
    const overviewBody = context.document.createElement("div");
    vm.runInContext("renderOverview", context)(overviewBody, {
        severity: "ok", counts: {}, findings: [], topQueries: { rows: top }, queryStore: { interval: 60 },
        waits: [["CPU", "1000"]], timeline: []
    });
    assert.ok(body.children.some(node => node["aria-label"] === "Top Queries"));
    assert.ok(!overviewBody.children.some(node => node["aria-label"] === "Top Queries"));
    assert.ok(!overviewBody.children.some(node => node.id === "top-heading"));
    const chartHelp = overviewBody.children.find(node => node.children[0] === "Kennzahlen: ");
    assert.equal(chartHelp.children.filter(node => node.className === "metric-help" && node.title).length, 9);
    const expected = {
        "#17": [
            "Ausführungen: 5", "Dauer gesamt (s): 12,3456", "Ø Dauer (ms): 2.469,12",
            "Max. Dauer (ms): 5.432,1", "CPU gesamt (s): 0,5007", "Logical Reads: 42.001",
            "Abbrüche / Fehler: 1", "Pläne: 2", "Auffällig: Ja (≥ 20 % der Gesamtdauer)"
        ],
        "#42 [dbo].[Laden]": [
            "Ausführungen: 15", "Dauer gesamt (s): 0,0001", "Ø Dauer (ms): 0,01",
            "Max. Dauer (ms): 0,1", "CPU gesamt (s): 0,0001", "Logical Reads: 50",
            "Abbrüche / Fehler: 0", "Pläne: 1", "Auffällig: Nein"
        ]
    };
    assert.equal(charts.length, 5);
    for (const [index, chart] of charts.slice(0, 4).entries()) {
        assert.equal(chart.data.labels[0], index % 2 ? "#42 [dbo].[Laden]" : "#17");
        const label = chart.options.plugins.tooltip.callbacks.label;
        chart.data.labels.forEach((query, dataIndex) => {
            assert.deepEqual(Array.from(label({ dataIndex })), expected[query]);
        });
    }
    assert.equal(charts[4].options.plugins.tooltip, undefined, "Waits sind keine Queries");
});

test("Übersicht bietet passende Prüfziele und berechnet Intervall-Durchschnitte pro Ausführung", () => {
    const charts = [];
    class Chart {
        static defaults = { font: {} };
        constructor(_canvas, config) { charts.push(config); }
    }
    const { context, body } = statusWebview(Chart);
    vm.runInContext("renderOverview", context)(body, {
        severity: "ok", counts: {}, findings: [], waits: [["Lock", "9000"], ["Buffer IO", "6000"], ["CPU", "1000"]],
        timeline: [["2026-01-01T09:00:00Z", "4", "1000", "100"], ["2026-01-01T10:00:00Z", "0", "0", "0"]]
    });
    const guideButtons = column => column.children.find(node => node.className === "actions guide-actions")
        .children.map(node => node.textContent);
    const [waits, timeline] = body.children.find(node => node.className === "grid").children;
    assert.deepEqual(guideButtons(waits), ["Blocking prüfen", "Top Queries: Logical Reads"]);
    assert.deepEqual(guideButtons(timeline), ["Top Queries: Ausführungen", "Regressionen prüfen"]);
    const footer = charts[1].options.plugins.tooltip.callbacks.footer;
    assert.deepEqual(Array.from(footer([{ dataIndex: 0 }])), ["Ø Dauer (ms): 250,00", "Ø CPU (ms): 25,00"]);
    assert.deepEqual(Array.from(footer([{ dataIndex: 1 }])), []);
});

test("Planverlauf zeigt Laufzeitkennzahlen je Plan und Intervall", () => {
    let chart;
    class Chart {
        static defaults = { font: {} };
        constructor(_canvas, config) { chart = config; }
    }
    const { context, body } = statusWebview(Chart);
    const first = "2026-01-01T09:00:00Z", second = "2026-01-01T10:00:00Z";
    vm.runInContext("renderDetail", context)(body, {
        query: "17", text: "SELECT 17", interval: 60, indexes: {},
        plans: [["2", "ja", "9", "88.9", "11.1", second], ["1", "", "2", "50", "15", first]],
        history: [
            ["1", first, "2", "50", "100", "90", "30", "10", "0", "15"],
            ["2", first, "5", "79.89", "399.5", "120.5", "60.1", "90", "1", "12.02"],
            ["2", second, "4", "100.15", "400.6", "200.5", "40.2", "8910", "2", "10.05"]
        ]
    });
    const [plan1, plan2] = chart.data.datasets;
    const table = body.children.find(node => node.className === "scroll").children[0];
    const rows = table.children.find(node => node.tag === "tbody").children;
    assert.deepEqual(rows.map(row => row.children.at(-1).children[0].children.map(button => button.textContent)),
        [["Plan anzeigen", "Unforce Plan"], ["Plan anzeigen", "Force Plan"]]);
    assert.notEqual(plan1.borderColor, plan2.borderColor);
    assert.deepEqual(rows.map(row => {
        const [dot, id] = row.children[0].children[0].children;
        return [id, dot.style.backgroundColor];
    }), [["2", plan2.borderColor], ["1", plan1.borderColor]]);
    assert.deepEqual(Array.from(plan1.data), [50, null]);
    assert.deepEqual(Array.from(plan2.data), [79.89, 100.15]);
    assert.deepEqual(Array.from(plan2.tooltip.callbacks.label({ dataIndex: 1 })), [
        "Plan 2", "Ausführungen: 4", "Dauer gesamt (s): 0,4006", "Ø Dauer (ms): 100,15",
        "Max. Dauer (ms): 200,5", "CPU gesamt (s): 0,0402", "Logical Reads: 8.910",
        "Abbrüche / Fehler: 2", "Ø CPU (ms): 10,05"
    ]);
    assert.ok(plan2.tooltip.callbacks.label({ dataIndex: 0 }).includes("Ausführungen: 5"));
    assert.ok(plan1.tooltip.callbacks.label({ dataIndex: 0 }).includes("Ausführungen: 2"));
});

test("Indexskripte lesen nur den Katalog; Planänderungen bleiben bestätigungspflichtig", async () => {
    const db = { profile: "demo", name: "Buch's Archiv" };
    const row = ["[dbo].[Buch]]Aktuell]", "[Id]", "", "[Titel]", "10", "88.5", "22", "1"];
    const command = new Map(), messages = [], delivered = [], errors = [], successes = [], clipboard = [];
    let connections = 0, statements = 0;
    const event = () => ({ dispose() {} });
    let receive, answer = async () => undefined, forced = true, offline = false;
    let catalogStatus = "ok";
    const catalogChecks = [];
    const planBatches = [];
    const api = {
        authenticationProviderId: "fixture",
        getActiveEditorConnectionId: async () => db.profile, getActiveDatabase: async () => db.name,
        connect: async (_token, profile, name) => {
            assert.deepEqual({ profile, name }, db);
            connections++;
            if (offline) throw new Error("not reachable");
            return "panel";
        },
        disconnect: async () => {},
        executeSimpleQuery: async (_token, uri, sql) => {
            statements++;
            assert.equal(uri, "panel");
            if (sql.includes("LEFT JOIN sys.indexes i")) {
                catalogChecks.push(sql);
                const metadata = [catalogStatus, "2", "[IX_Bestand]", "NONCLUSTERED", "0", "0", "0", "0", "([Id]>(0))\nAND ([Id]<(9))"];
                const rows = catalogStatus === "ok" ? [
                    [...metadata, "[Id]", "1", "1", "0", "1", "1"],
                    [...metadata, "[Titel]", "0", "0", "1", "1", "1"]
                ] : [[catalogStatus]];
                return { rows: rows.map(r => r.map(displayValue => ({ displayValue }))) };
            }
            if (/EXEC @rc=sys\.sp_query_store_(?:un)?force_plan/.test(sql)) {
                planBatches.push(sql);
                forced = !sql.includes("sp_query_store_unforce_plan");
                return { rows: [[{ displayValue: "updated" }]] };
            }
            const rows = sql === health.queryStoreSql ? [["READ_WRITE", "READ_WRITE", "10", "100", "60"]]
                : sql === health.missingIndexSql ? [row]
                : sql === health.unusedIndexSql ? [["[dbo].[Buch]]Aktuell]", "[IX_alt]", "14", "8.2"]]
                : sql === health.serverStartSql ? [["2026-01-01 09:00"]]
                : sql === health.blockingSql ? [["Blockiert", "52", "75", "31", "LCK_M_S", "demo", "fixture", "Toolbelt", "SELECT 5"]]
                : sql.includes("DECLARE @mid") ? [["1", "[dbo].[Buch]]Aktuell]", "|SELECT '```'\n-- Diagnose|", "5", "8", "10", "20", "2.5", "120", "2", "1"]]
                : sql === qs.queryInfoSql("1") ? [["1", "dbo.Buch", "1"]]
                : sql === qs.queryTextSql("1") ? [["|SELECT 42|"]]
                : sql.includes("GROUP BY p.plan_id, p.is_forced_plan") ? [["13", forced ? "ja" : "", "12"]]
                : sql === qs.missingIndexFragmentsSql("1") ? [["1", `|<MissingIndexGroup Impact="10"><MissingIndex Schema="[dbo]" Table="[Buch]"><ColumnGroup Usage="EQUALITY"><Column Name="[Id]" /></ColumnGroup></MissingIndex></MissingIndexGroup>|`]]
                : [];
            return { rows: rows.map(r => r.map(displayValue => ({ displayValue }))) };
        }
    };
    const panel = {
        webview: { cspSource: "vscode-resource:", asWebviewUri: uri => uri, onDidReceiveMessage: fn => { receive = fn; return event(); },
            postMessage: async message => { messages.push(message); return true; } },
        onDidDispose: event
    };
    const vscode = {
        Uri: { joinPath: (...parts) => parts.join("/") },
        ViewColumn: { Active: -1 }, ProgressLocation: { Notification: 15 },
        extensions: { getExtension: () => ({ activate: async () => ({ getSharedConnectionsApi: () => api }) }) },
        authentication: { getSession: async () => ({ accessToken: "fixture" }) },
        env: { clipboard: { writeText: async text => { clipboard.push(text); } } },
        commands: { registerCommand: (name, fn) => { command.set(name, fn); return event(); } },
        window: { createWebviewPanel: () => panel, withProgress: async (_options, fn) => fn(),
            showWarningMessage: async () => answer(),
            showErrorMessage: async text => { errors.push(text); }, showInformationMessage: async text => { successes.push(text); } }
    };
    const original = Module._load;
    let registerDatenbankstatus;
    try {
        Module._load = function(name, ...args) {
            if (name === "vscode") return vscode;
            if (name === "../objektskripte/destination") return { deliver: async (...parameters) => { delivered.push(parameters); } };
            return original.call(this, name, ...args);
        };
        ({ registerDatenbankstatus } = require("../out/datenbankstatus/panel"));
    } finally { Module._load = original; }
    registerDatenbankstatus({ subscriptions: [], extensionUri: "fixture" });
    await command.get("sqlToolbelt.dbStatus")();
    const load = async (section, request) => {
        await receive({ action: "load", section, request, range: { preset: "1h" }, queryId: "1" });
        const reply = messages.at(-1);
        assert.equal(reply.error, undefined);
        return reply.data;
    };
    const first = (await load("problems", 1)).missing.rows[0][8];
    const beforeCopy = connections;
    await receive({ action: "copyProblemContext", request: 1, text: "Nicht aus der Webview übernehmen" });
    assert.equal(connections, beforeCopy, "Kopieren benötigt keine neue Verbindung");
    assert.equal(clipboard.length, 1);
    assert.match(clipboard[0], /Datenbank: "Buch's Archiv".*Query-Store-Zeitraum \(UTC\): .*Z bis .*Z/s);
    assert.match(clipboard[0], /````sql\nSELECT '```'\n-- Diagnose\n````/);
    assert.match(clipboard[0], /## Fehlende Indizes[\s\S]+CREATE NONCLUSTERED INDEX \[IX_Buch_Aktuell_Id\]/);
    assert.match(clipboard[0], /## Ungenutzte Indizes[\s\S]+\[IX_alt\]/);
    assert.match(clipboard[0], /## Blocking & lange Transaktionen[\s\S]+LCK_M_S[\s\S]+SELECT 5/);
    for (const internal of ["Nicht aus der Webview übernehmen", first]) assert.ok(!clipboard[0].includes(internal));
    assert.match(successes.pop(), /Problem-Kontext kopiert/);
    await receive({ action: "copyProblemContext", request: 0 });
    assert.equal(clipboard.length, 1);
    assert.match(errors.pop(), /nicht mehr verfügbar/);
    await receive({ action: "createIndex", script: first });
    assert.equal(connections, beforeCopy, "die entfernte Anlegeaktion löst keine Datenbankverbindung aus");
    await receive({ action: "openScript", script: first });
    assert.equal(catalogChecks.length, 1);
    assert.ok(catalogChecks[0].includes(Buffer.from(row[0], "utf16le").toString("hex")));
    const [[destination, sql, target]] = delivered;
    assert.deepEqual([destination, target], ["editor", db]);
    assert.match(sql, /CREATE NONCLUSTERED INDEX .*[\s\S]+ON \[dbo\]\.\[Buch\]\]Aktuell\] \(\[Id\]\)[\s\S]+INCLUDE \(\[Titel\]\);/);
    const comments = sql.split("\n\n")[1].trimEnd().split("\n");
    assert.ok(comments.every(line => line.startsWith("--")));
    for (const fragment of ["Schlüssel: [Id] DESC", "INCLUDE: [Titel]", "-- AND ([Id]<(9))", "-- ALTER INDEX [IX_Bestand]"]) {
        assert.ok(comments.join("\n").includes(fragment), fragment);
    }
    const plan = (await load("detail", 1)).indexes.rows[0].script;
    const beforeQueryCopy = [connections, statements];
    await receive({ action: "copyQueryContext", request: 1, text: "Fremder Inhalt" });
    assert.equal(clipboard.length, 2);
    assert.match(clipboard[1], /Query-ID: 1[\s\S]+SELECT 42[\s\S]+13\tja\t12[\s\S]+CREATE NONCLUSTERED INDEX/);
    assert.ok(!clipboard[1].includes(plan));
    assert.doesNotMatch(clipboard[1], /Fremder Inhalt/);
    assert.match(successes.pop(), /Query-Kontext kopiert/);
    await receive({ action: "copyQueryContext", request: 0 });
    assert.equal(clipboard.length, 2);
    assert.match(errors.pop(), /nicht mehr verfügbar/);
    assert.deepEqual([connections, statements], beforeQueryCopy, "Query-Kontext benötigt weder Verbindung noch Abfrage");
    catalogStatus = "wrongDatabase";
    await receive({ action: "openScript", script: plan });
    assert.match(errors.pop(), /Andere Zieldatenbank/);
    assert.equal(delivered.length, 1);

    const changePlan = (force, request, planId = "13") => receive({ action: "setPlanForced", queryId: "1", planId, force, request });
    answer = async () => undefined;
    await changePlan(false, 1);
    assert.equal(planBatches.length, 0, "Abbruch ändert keinen Plan");
    answer = async () => "Unforce Plan";
    await changePlan(false, 1, "14");
    assert.equal(planBatches.length, 0, "fremde Pläne werden nicht ausgeführt");
    await changePlan(false, 1);
    assert.equal(forced, false);
    assert.match(planBatches[0], /sp_query_store_unforce_plan @query_id=1, @plan_id=13/);
    assert.match(planBatches[0], /AND is_forced_plan=0/);
    assert.deepEqual(messages.at(-1), { action: "planChanged" });
    assert.equal((await load("detail", 2)).plans[0][1], "");
    await changePlan(false, 2);
    assert.equal(planBatches.length, 1, "ein nicht erzwungener Plan kann nicht freigegeben werden");
    answer = async () => "Force Plan";
    await changePlan(true, 1);
    assert.equal(planBatches.length, 1, "veraltete Anfragen dürfen keine Erzwingung auslösen");
    await changePlan(true, 2);
    assert.equal(forced, true);
    assert.match(planBatches[1], /AND is_forced_plan=0[\s\S]+sp_query_store_force_plan @query_id=1, @plan_id=13[\s\S]+AND is_forced_plan=1/);
    assert.deepEqual(messages.at(-1), { action: "planChanged" });
    offline = true;
    await receive({ action: "load", section: "overview", request: 1, range: { preset: "1h" } });
    assert.equal(messages.at(-1).unreachable, true);
    assert.match(messages.at(-1).error, /nicht erreichbar/);
    await receive({ action: "load", section: "overview", request: 2, range: { preset: "invalid" } });
    assert.equal(messages.at(-1).unreachable, false);
});

test("Datenbankknoten im SQL-Server-Explorer liefern Profil und Datenbank", () => {
    const server = { connectionProfile: { id: "p1" } };
    assert.deepEqual(explorerDatabase({ nodeType: "Database", metadata: { metadataTypeName: "Database", name: "Anlagen" }, parentNode: { parentNode: server } }),
        { profile: "p1", name: "Anlagen" });
    assert.throws(() => explorerDatabase({ nodeType: "Table", metadata: { name: "T" }, parentNode: server }), /Datenbank auswählen/);
    assert.throws(() => explorerDatabase({ nodeType: "Database", label: "X" }), /keinem gespeicherten/);
    const manifest = require("../package.json");
    const menu = manifest.contributes.menus["view/item/context"].find(item => item.command === "sqlToolbelt.dbStatus.explorer");
    assert.match(menu.when, /view == objectExplorer && viewItem =~ \/\\btype=Database\\b\//);
    assert.ok(manifest.contributes.commands.some(c => c.command === "sqlToolbelt.dbStatus"));
});

test("Kopiersymbol im Query-Detail sendet nur die Kennung der angezeigten Anfrage", () => {
    const messages = [];
    const { context, body } = statusWebview(undefined, message => messages.push({ ...message }));
    vm.runInContext("requests.detail=7", context);
    vm.runInContext("renderDetail", context)(body, {
        query: "17", text: "SELECT 17", interval: 60, indexes: { rows: [] }, plans: [], history: []
    });
    const [heading, copy] = body.children[0].children;
    assert.equal(heading.textContent, "Query 17");
    assert.equal(copy.tag, "button");
    assert.match(copy.className, /copy-context/);
    assert.ok(!copy.textContent);
    assert.equal(copy["aria-label"], "Kontext für AI-Agent kopieren");
    assert.equal(copy.title, copy["aria-label"]);
    vm.runInContext("requests.detail=8", context);
    copy.onclick();
    assert.deepEqual(messages.at(-1), { action: "copyQueryContext", request: 7 });
});

test("Query-Kontext enthält die geladenen Laufzeitdaten und schützt Markdown-Codeblöcke", () => {
    const { queryContext } = require("../out/datenbankstatus/queryContext");
    const range = rangeFor("1h", new Date());
    const data = { query: "7", object: "[dbo].[p]", planCount: 2, text: "SELECT '```'", interval: 60,
        plans: [["11", "", "5", "2.00", "1.00", "2026-01-02T00:00:00Z"]], history: [["11", "2026-01-02T00:00:00Z", "5", "2", "10", "3", "5", "50", "0", "1"]],
        indexes: { error: "Keine Leserechte" } };
    const text = queryContext("DB", range, data);
    assert.match(text, /Datenbank: "DB".*Query-ID: 7.*Zeitraum \(UTC\): .*Z bis .*Z/s);
    assert.match(text, /````sql\nSELECT '```'\n````/);
    assert.match(text, /11\t2026-01-02T00:00:00Z\t5\t2\t10\t3\t5\t50\t0\t1/);
    assert.match(text, /Keine Leserechte/);
    assert.doesNotMatch(text, /Showplan-XML|Wartezeiten je Plan|Kompilierdaten/);
});
