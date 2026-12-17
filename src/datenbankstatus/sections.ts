import { ToolkitError } from "../mssql/connection";
import * as health from "./health";
import type { Finding } from "./health";
import { createIndexScript, missingIndexes, uniqueIndexes, type MissingIndex } from "./plan";
import { queryObjects } from "./queryObjects";
import * as qs from "./queryStore";
import type { Run } from "./queryStore";
import type { Range } from "./zeitraum";

export const sections = ["overview", "top", "problems", "detail"] as const;
export type Section = typeof sections[number];

export interface Script { sql: string; label: string; index: Pick<MissingIndex, "table" | "database"> }

const inactive = "Query Store ist für diese Datenbank nicht aktiv.";

async function attempt<T>(work: () => Promise<T>): Promise<{ rows: T } | { error: string }> {
    try { return { rows: await work() }; }
    catch (error) { return { error: error instanceof ToolkitError ? error.message : "Nicht verfügbar. Leserechte prüfen." }; }
}

async function queryStore(run: Run) {
    const [row] = await run(health.queryStoreSql);
    const state = row?.[0] ?? "OFF";
    return { state, interval: qs.num(row?.[4]), active: state === "READ_WRITE" || state === "READ_ONLY", row };
}

async function requireQueryStore(run: Run) {
    const store = await queryStore(run);
    if (!store.active) throw new ToolkitError(inactive);
    return store;
}

async function check(area: string, run: () => Promise<Finding[]>) {
    try { return await run(); } catch { return [health.unavailable(area)]; }
}

export async function overview(run: Run, range: Range) {
    const store = await queryStore(run).catch(() => undefined);
    const indexes = await attempt(() => run(health.missingIndexSql));
    const findings: Finding[] = [
        ...await check("Konfiguration", async () => health.evaluateDatabase(await run(health.databaseSql))),
        ...await check("Backup", async () => health.evaluateBackups(await run(health.backupSql))),
        ...await check("Integrität", async () => health.evaluateSuspectPages(await run(health.suspectPagesSql))),
        ...(store ? health.evaluateQueryStore(store.row ? [store.row] : []) : [health.unavailable("Query Store")]),
        ...await check("Speicher", async () => health.evaluateStorage(await run(health.storageSql))),
        ...await check("Blocking", async () => health.evaluateBlocking(await run(health.blockingSql))),
        ...("rows" in indexes ? health.evaluateMissingIndexes(indexes.rows) : [health.unavailable("Indizes")])
    ];
    let waits: string[][] = [], timeline: string[][] = [];
    let regressionCount: number | undefined;
    if (store?.active) {
        const waitData = await attempt(() => run(qs.waitsSql(range)));
        if ("rows" in waitData) {
            waits = waitData.rows;
            findings.push(...health.evaluateWaits(waits));
        } else findings.push(health.unavailable("Waits"));
        findings.push(...await check("Regression", async () => {
            const rows = await run(qs.regressionsSql(range));
            regressionCount = qs.num(rows[0]?.[10]);
            return health.evaluateRegressions(rows);
        }));
        timeline = await run(qs.timelineSql(range)).catch(() => []);
    }
    const topQueries = store?.active ? await attempt(() => queryRows(run, qs.topQueriesSql(range, "duration"))) : undefined;
    const standout = topQueries && "rows" in topQueries ? topQueries.rows.rows.filter(row => row[11] === "1").length : undefined;
    if (standout) findings.push({ severity: "warning", area: "Top Queries",
        finding: `${standout} Query(s) mit je mindestens ${qs.standoutPercent} % der erfassten Query-Laufzeit.`,
        action: "Im Tab Top Queries die Ausführungspläne prüfen." });
    else if (topQueries && "error" in topQueries) findings.push(health.unavailable("Top Queries"));
    const order = health.severities;
    findings.sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity));
    return {
        severity: health.worst(findings), findings, waits, timeline,
        topQueries,
        counts: {
            regressions: regressionCount,
            indexes: "rows" in indexes ? qs.num(indexes.rows[0]?.[8]) : undefined,
            queries: standout
        },
        queryStore: store ? { state: store.state, interval: store.interval, message: store.active ? "" : inactive } : undefined
    };
}

export async function top(run: Run, range: Range, metric: unknown) {
    const sql = qs.topQueriesSql(range, metric);
    const store = await requireQueryStore(run);
    return { ...await queryRows(run, sql), interval: store.interval };
}

async function queryRows(run: Run, sql: string) {
    const rows = (await run(sql)).map(([id, owner, text, ...stats]) => [id, owner, qs.joinChunks([[text]]), ...stats]);
    const objects = await attempt(() => queryObjects(run, rows));
    return { rows, objects, previewLength: qs.previewLength };
}

export async function problems(run: Run, range: Range, addScript: (script: Script) => string) {
    const store = await queryStore(run).catch(() => undefined);
    const regressionData = store?.active ? await attempt(() => queryRows(run, qs.regressionsSql(range))) : { error: inactive };
    const regressions = "rows" in regressionData ? regressionData.rows : regressionData;
    const missing = await attempt(async () => (await run(health.missingIndexSql)).map(row => {
        const index = health.dmvIndex(row);
        const note = `Vorschlag aus sys.dm_db_missing_index_details: Impact ${index.impact} %, ${qs.num(row[4])} Seeks/Scans. Vor dem Anlegen mit bestehenden Indizes abgleichen.`;
        return [...row.slice(0, 8), addScript({ sql: createIndexScript(index, note), label: "Index " + index.table, index: { table: index.table } })];
    }));
    const unused = await attempt(() => run(health.unusedIndexSql));
    const serverStart = await run(health.serverStartSql).then(rows => rows[0]?.[0] ?? "", () => "");
    const blocking = await attempt(() => run(health.blockingSql));
    return { regressions, missing, unused, serverStart, blocking, interval: store?.interval ?? 0 };
}

export async function detail(run: Run, range: Range, id: unknown, addScript: (script: Script) => string) {
    const query = qs.queryId(id);
    const store = await requireQueryStore(run);
    const [info] = await run(qs.queryInfoSql(query));
    if (!info) throw new ToolkitError(`Query ${query} ist nicht im Query Store.`);
    const text = qs.joinChunks(await run(qs.queryTextSql(query)));
    const plans = await run(qs.plansSql(range, query));
    const history = await run(qs.historySql(range, query));
    const indexes = await attempt(async () => {
        const found = (await run(qs.missingIndexFragmentsSql(query))).flatMap(([, fragment]) => missingIndexes(qs.joinChunks([[fragment]])));
        return uniqueIndexes(found).map(index => {
            const sql = createIndexScript(index, `Vorschlag aus dem Ausführungsplan von Query ${query}: geschätzter Impact ${index.impact.toFixed(1)} %. Vor dem Anlegen mit bestehenden Indizes abgleichen.`);
            const { table, database } = index;
            return { impact: index.impact, table, database, sql, script: addScript({ sql, label: `Index ${table}`, index: { table, database } }) };
        });
    });
    return { query, object: info[1], planCount: qs.num(info[2]), text, plans, history, indexes, interval: store.interval };
}
