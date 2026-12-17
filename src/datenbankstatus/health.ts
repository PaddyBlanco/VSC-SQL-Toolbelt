import { ToolkitError } from "../mssql/connection";
import { num } from "./queryStore";
import type { MissingIndex } from "./plan";

export const severities = ["critical", "warning", "info", "ok"] as const;
export type Severity = typeof severities[number];

export interface Finding {
    severity: Severity;
    area: string;
    finding: string;
    action: string;
}

const day = 1440;
const de = (value: number) => value.toLocaleString("de-DE", { maximumFractionDigits: 1 });
const ok = (area: string, finding: string): Finding => ({ severity: "ok", area, finding, action: "" });

export function age(minutes: number) {
    if (minutes < 120) return `${Math.max(0, Math.round(minutes))} min`;
    if (minutes < 2 * day) return `${Math.round(minutes / 60)} h`;
    return `${Math.round(minutes / day)} Tage`;
}

// Incomplete checks also prevent an all-clear.
export function worst(findings: Finding[]): Severity {
    if (findings.some(f => f.severity === "critical")) return "critical";
    return findings.some(f => f.severity !== "ok") ? "warning" : "ok";
}

export function unavailable(area: string): Finding {
    return { severity: "info", area, finding: "Nicht prüfbar.", action: "Leserechte (VIEW DATABASE STATE, VIEW SERVER STATE, msdb) und SQL-Server-Version prüfen." };
}

const ageMinutes = (value: string | undefined) => value === undefined || value === "" || value === "NULL" ? undefined : num(value);

export const databaseSql = `SELECT d.state_desc, CAST(d.is_auto_close_on AS int), CAST(d.is_auto_shrink_on AS int),
 CAST(d.is_auto_create_stats_on AS int), CAST(d.is_auto_update_stats_on AS int)
FROM sys.databases d WHERE d.database_id=DB_ID()`;

export function evaluateDatabase([row]: string[][]): Finding[] {
    if (!row) return [unavailable("Konfiguration")];
    const [state, autoClose, autoShrink, autoCreate, autoUpdate] = row;
    const findings: Finding[] = [];
    const config = (problem: boolean, finding: string, action: string) => {
        if (problem) findings.push({ severity: "warning", area: "Konfiguration", finding, action });
    };
    if (state !== "ONLINE") findings.push({ severity: "critical", area: "Konfiguration", finding: `Datenbankstatus ${state}.`, action: "Ursache im SQL-Server-Log prüfen." });
    config(autoClose === "1", "Auto-Close ist aktiv.", "ALTER DATABASE … SET AUTO_CLOSE OFF");
    config(autoShrink === "1", "Auto-Shrink ist aktiv.", "ALTER DATABASE … SET AUTO_SHRINK OFF");
    config(autoCreate !== "1", "Auto-Create-Statistik ist aus.", "ALTER DATABASE … SET AUTO_CREATE_STATISTICS ON");
    config(autoUpdate !== "1", "Auto-Update-Statistik ist aus.", "ALTER DATABASE … SET AUTO_UPDATE_STATISTICS ON");
    if (!findings.length) findings.push(ok("Konfiguration", "Datenbankoptionen unauffällig."));
    return findings;
}

export const backupHistoryDays = 30;
const minimumGaps = 3;

// Include copy-only full backups. The median describes the usual interval, p90 absorbs minor delays.
export const backupSql = `SET NOCOUNT ON;
WITH fullBackups AS (
 SELECT backup_finish_date FROM msdb.dbo.backupset WHERE database_name=DB_NAME() AND type='D'
), gaps AS (
 SELECT DATEDIFF(minute, LAG(backup_finish_date) OVER (ORDER BY backup_finish_date), backup_finish_date) AS gap
 FROM fullBackups WHERE backup_finish_date>DATEADD(day,-${backupHistoryDays},GETDATE())
), intervals AS (
 SELECT PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY gap) OVER () AS med,
        PERCENTILE_CONT(0.9) WITHIN GROUP (ORDER BY gap) OVER () AS p90
 FROM gaps WHERE gap IS NOT NULL
)
SELECT COALESCE(CAST(DATEDIFF(minute,(SELECT MAX(backup_finish_date) FROM fullBackups),GETDATE()) AS nvarchar(20)),N''),
 CAST(COUNT(*) AS nvarchar(20)),
 COALESCE(CAST(CAST(ROUND(MAX(med),0) AS bigint) AS nvarchar(20)),N''),
 COALESCE(CAST(CAST(CEILING(MAX(p90)) AS bigint) AS nvarchar(20)),N'')
FROM intervals`;

const interval = (minutes: number) => minutes % day === 0 ? `${minutes / day === 1 ? "täglich" : `alle ${minutes / day} Tage`}`
    : minutes % 60 === 0 ? `alle ${minutes / 60} h` : `alle ${minutes} min`;

export function evaluateBackups([row]: string[][]): Finding[] {
    if (!row) return [unavailable("Backup")];
    const [ageText, gapsText, medianText, limitText] = row;
    const current = ageMinutes(ageText);
    if (current === undefined) {
        return [{ severity: "critical", area: "Backup", finding: "Vollbackup: keines gefunden.", action: "Backup-System einrichten bzw. letzten Joblauf prüfen." }];
    }
    const gaps = num(gapsText), limit = num(limitText);
    const last = `Vollbackup: zuletzt vor ${age(current)}.`;
    if (gaps < minimumGaps || limit < 1) {
        return [{ severity: "info", area: "Backup", finding: `${last} Intervall nicht ermittelbar (zu wenig Backups in den letzten ${backupHistoryDays} Tagen).`,
            action: "Backup-Zeitplan prüfen." }];
    }
    const summary = `${last} Intervall ${interval(num(medianText))}, Grenze ${age(limit)} (aus ${gaps} Abständen der letzten ${backupHistoryDays} Tage).`;
    return [current > limit
        ? { severity: "critical", area: "Backup", finding: `${summary} Intervall überschritten.`, action: "Backup-System (Agent-Job, Veeam o. Ä.) und letzten Lauf prüfen." }
        : ok("Backup", summary)];
}

export const suspectPagesSql = `SELECT COUNT(*) FROM msdb.dbo.suspect_pages WHERE database_id=DB_ID() AND event_type IN (1,2,3)`;

export function evaluateSuspectPages([row]: string[][]): Finding[] {
    const count = num(row?.[0]);
    return count > 0
        ? [{ severity: "critical", area: "Integrität", finding: `${count} Einträge in msdb.dbo.suspect_pages.`, action: "Sofort DBCC CHECKDB ausführen und Speicher prüfen." }]
        : [ok("Integrität", "Keine Suspect Pages.")];
}

export const queryStoreSql = `SELECT actual_state_desc, desired_state_desc, CAST(current_storage_size_mb AS bigint), CAST(max_storage_size_mb AS bigint), CAST(interval_length_minutes AS bigint), CAST(readonly_reason AS bigint)
FROM sys.database_query_store_options`;

const storeFullReason = 65536;

export function evaluateQueryStore([row]: string[][]): Finding[] {
    if (!row) return [unavailable("Query Store")];
    const [actual, desired, used, max, , reason] = row;
    const findings: Finding[] = [];
    const percent = num(max) > 0 ? num(used) / num(max) * 100 : 0;
    if (actual !== "READ_WRITE") {
        const full = actual === "READ_ONLY" && (percent >= 100 || num(reason) === storeFullReason);
        findings.push({ severity: full ? "critical" : "warning", area: "Query Store",
            finding: `Query Store ist ${actual} (gewünscht ${desired})${full ? ", weil der Speicher voll ist" : ""}.`,
            action: "Speichergrenze und readonly_reason prüfen, Query Store auf READ_WRITE setzen." });
    }
    const fillAction = "MAX_STORAGE_SIZE_MB erhöhen oder Aufbewahrung (STALE_QUERY_THRESHOLD_DAYS) verkürzen.";
    const display = de(Math.floor(percent * 10) / 10);
    if (percent >= 95) findings.push({ severity: percent >= 100 ? "critical" : "warning", area: "Query Store", finding: `Query Store zu ${display} % gefüllt (${used}/${max} MB).`, action: fillAction });
    if (!findings.length) findings.push(ok("Query Store", `Query Store READ_WRITE, ${display} % gefüllt.`));
    return findings;
}

export const storageSql = `SET QUOTED_IDENTIFIER ON;
SELECT f.logmb, f.datamb, COALESCE(f.pct,N''), CAST(l.used_log_space_in_percent AS decimal(5,1)), d.log_reuse_wait_desc
FROM (SELECT SUM(CASE WHEN type=1 THEN CAST(size AS bigint) ELSE 0 END)*8/1024 AS logmb,
 SUM(CASE WHEN type=0 THEN CAST(size AS bigint) ELSE 0 END)*8/1024 AS datamb,
 STUFF((SELECT N', '+name FROM sys.database_files WHERE is_percent_growth=1 FOR XML PATH(''),TYPE).value('.','nvarchar(max)'),1,2,N'') AS pct
 FROM sys.database_files) f
CROSS JOIN sys.dm_db_log_space_usage l
JOIN sys.databases d ON d.database_id=DB_ID()`;

export function evaluateStorage([row]: string[][]): Finding[] {
    if (!row) return [unavailable("Speicher")];
    const [logMb, dataMb, percentGrowth, logPercent, reuseWait] = row;
    const findings: Finding[] = [];
    const used = num(logPercent);
    const logAction = `Wartegrund log_reuse_wait_desc: ${reuseWait}. Log-Backups bzw. lange Transaktionen prüfen.`;
    if (used > 75) findings.push({ severity: "warning", area: "Speicher", finding: `Transaktionslog zu ${de(used)} % gefüllt.`, action: logAction });
    if (num(logMb) > num(dataMb)) {
        findings.push({ severity: "warning", area: "Speicher", finding: `Log-Datei (${logMb} MB) größer als Datendateien (${dataMb} MB).`, action: logAction });
    }
    if (percentGrowth) {
        findings.push({ severity: "warning", area: "Speicher", finding: `Autogrowth in Prozent: ${percentGrowth}.`, action: "Feste Wachstumsschritte in MB einstellen." });
    }
    if (!findings.length) findings.push(ok("Speicher", `Log zu ${de(used)} % gefüllt, Daten ${dataMb} MB, Log ${logMb} MB.`));
    return findings;
}

const sessionColumns = `COALESCE(s.login_name,N''), COALESCE(s.host_name,N''), COALESCE(s.program_name,N'')`;

export const blockingSql = `SET NOCOUNT ON;
IF HAS_PERMS_BY_NAME(NULL,NULL,'VIEW SERVER STATE')=0 THROW 50000, 'VIEW SERVER STATE', 1;
SELECT N'Blockiert', r.session_id, r.blocking_session_id, CAST(r.wait_time/1000 AS bigint), COALESCE(r.wait_type,N''),
 ${sessionColumns}, COALESCE(LEFT(t.text,300),N'')
FROM sys.dm_exec_requests r JOIN sys.dm_exec_sessions s ON s.session_id=r.session_id
OUTER APPLY sys.dm_exec_sql_text(r.sql_handle) t
WHERE r.blocking_session_id<>0 AND r.database_id=DB_ID()
UNION ALL
SELECT N'Offene Transaktion', st.session_id, 0, CAST(DATEDIFF(second,at.transaction_begin_time,GETDATE()) AS bigint), N'',
 ${sessionColumns}, COALESCE(LEFT(t.text,300),N'')
FROM sys.dm_tran_session_transactions st
JOIN sys.dm_tran_active_transactions at ON at.transaction_id=st.transaction_id
JOIN sys.dm_exec_sessions s ON s.session_id=st.session_id
LEFT JOIN sys.dm_exec_connections c ON c.session_id=st.session_id
OUTER APPLY sys.dm_exec_sql_text(c.most_recent_sql_handle) t
WHERE at.transaction_begin_time<DATEADD(minute,-5,GETDATE())
 AND EXISTS (SELECT 1 FROM sys.dm_tran_database_transactions dt WHERE dt.transaction_id=st.transaction_id AND dt.database_id=DB_ID())
ORDER BY 4 DESC`;

export function evaluateBlocking(rows: string[][]): Finding[] {
    const blocked = rows.filter(row => row[0] === "Blockiert").map(row => num(row[3]));
    const transactions = rows.filter(row => row[0] !== "Blockiert").map(row => num(row[3]));
    const findings: Finding[] = [];
    const longest = Math.max(0, ...blocked);
    const blockAction = "Im Tab Probleme die blockierende Sitzung prüfen.";
    if (longest > 10) findings.push({ severity: "warning", area: "Blocking", finding: `${blocked.length} blockierte Anfrage(n), längste ${longest} s.`, action: blockAction });
    const oldest = Math.max(0, ...transactions);
    if (oldest > 600) {
        findings.push({ severity: "warning", area: "Blocking", finding: `Transaktion seit ${age(oldest / 60)} offen.`, action: "Sitzung im Tab Probleme prüfen; offene Transaktionen halten Sperren und Log." });
    }
    if (!findings.length) findings.push(ok("Blocking", "Kein relevantes Blocking."));
    return findings;
}

export function evaluateWaits(rows: string[][]): Finding[] {
    const total = rows.reduce((sum, row) => sum + num(row[1]), 0);
    if (!total) return [ok("Waits", "Keine Wartezeiten im Zeitraum.")];
    const share = (category: string) => num(rows.find(row => row[0] === category)?.[1]) / total * 100;
    const findings: Finding[] = [];
    for (const [category, action] of [["Lock", "Blockierende Queries und Transaktionsdauer prüfen."],
        ["Memory", "Memory Grants der Top Queries und Server-Arbeitsspeicher prüfen."]] as const) {
        const percent = share(category);
        if (percent >= 25) findings.push({ severity: "warning", area: "Waits", finding: `${category}-Waits: ${Math.round(percent)} % der Wartezeit.`, action });
    }
    if (!findings.length) findings.push(ok("Waits", `Größte Wait-Kategorie: ${rows[0][0]} (${Math.round(num(rows[0][1]) / total * 100)} %).`));
    return findings;
}

export function evaluateRegressions(rows: string[][]): Finding[] {
    const ratio = Math.max(0, ...rows.map(row => num(row[7])));
    const action = "Im Tab Probleme die Pläne der Query vergleichen.";
    if (rows.length) return [{ severity: "warning", area: "Regression", finding: `${num(rows[0][10])} Regression(en), bis ${de(ratio)}× Ø-Dauer in den angezeigten Ergebnissen.`, action }];
    return [ok("Regression", "Keine deutliche Regression im Zeitraum.")];
}

export const highImpact = { impact: 80, accesses: 1000 } as const;
export const missingIndexSql = `SELECT TOP (25) QUOTENAME(OBJECT_SCHEMA_NAME(d.object_id))+N'.'+QUOTENAME(OBJECT_NAME(d.object_id)),
 COALESCE(d.equality_columns,N''), COALESCE(d.inequality_columns,N''), COALESCE(d.included_columns,N''),
 s.user_seeks+s.user_scans, CAST(s.avg_user_impact AS decimal(5,1)),
 CAST(s.avg_total_user_cost*s.avg_user_impact*(s.user_seeks+s.user_scans) AS decimal(19,0)), COUNT(*) OVER (PARTITION BY d.object_id),
 COUNT(CASE WHEN s.avg_user_impact>${highImpact.impact} AND s.user_seeks+s.user_scans>=${highImpact.accesses} THEN 1 END) OVER ()
FROM sys.dm_db_missing_index_details d
JOIN sys.dm_db_missing_index_groups g ON g.index_handle=d.index_handle
JOIN sys.dm_db_missing_index_group_stats s ON s.group_handle=g.index_group_handle
WHERE d.database_id=DB_ID() ORDER BY 7 DESC`;

export function evaluateMissingIndexes(rows: string[][]): Finding[] {
    const strong = num(rows[0]?.[8]);
    return strong
        ? [{ severity: "warning", area: "Indizes", finding: `${strong} fehlende(r) Index(e) mit hohem Impact.`, action: "Im Tab Probleme prüfen und mit bestehenden Indizes zusammenfassen." }]
        : [ok("Indizes", "Keine fehlenden Indizes mit hohem Impact.")];
}

const quotedName = String.raw`\[(?:[^\]]|\]\])+\]`;
const qualifiedName = new RegExp(`^${quotedName}\\.${quotedName}$`);
const nameList = new RegExp(`^${quotedName}(?:,\\s*${quotedName})*$`);

function invalidIndex() {
    return new ToolkitError("Ungültiger Indexvorschlag. Tabelle oder Spalten konnten nicht eindeutig gelesen werden.");
}

function names(list: string) {
    if (list === "") return [];
    if (!nameList.test(list)) throw invalidIndex();
    return Array.from(list.matchAll(new RegExp(quotedName, "g")), match => match[0]);
}

export function dmvIndex(row: string[]): MissingIndex {
    const [table, equalityList, inequalityList, includeList] = row;
    if (!qualifiedName.test(table)) throw invalidIndex();
    const equality = names(equalityList), inequality = names(inequalityList), include = names(includeList);
    if (!equality.length && !inequality.length) throw invalidIndex();
    return { impact: num(row[5]), table, equality, inequality, include };
}

export const unusedIndexSql = `SELECT TOP (25) QUOTENAME(OBJECT_SCHEMA_NAME(i.object_id))+N'.'+QUOTENAME(OBJECT_NAME(i.object_id)), QUOTENAME(i.name),
 COALESCE(u.user_updates,0),
 CAST(COALESCE((SELECT SUM(ps.used_page_count) FROM sys.dm_db_partition_stats ps WHERE ps.object_id=i.object_id AND ps.index_id=i.index_id),0)*8/1024.0 AS decimal(19,1))
FROM sys.indexes i JOIN sys.objects o ON o.object_id=i.object_id AND o.is_ms_shipped=0 AND o.type='U'
LEFT JOIN sys.dm_db_index_usage_stats u ON u.database_id=DB_ID() AND u.object_id=i.object_id AND u.index_id=i.index_id
WHERE i.type=2 AND i.is_unique=0 AND i.is_primary_key=0 AND i.is_unique_constraint=0 AND i.is_disabled=0 AND i.is_hypothetical=0
 AND COALESCE(u.user_seeks+u.user_scans+u.user_lookups,0)=0
ORDER BY 3 DESC, 4 DESC`;

export const serverStartSql = `SELECT CONVERT(nvarchar(16),create_date,120) FROM sys.databases WHERE database_id=2`;
