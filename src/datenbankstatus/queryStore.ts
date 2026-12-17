import { ToolkitError } from "../mssql/connection";
import { nameLiteral } from "../mssql/columns";
import { sqlTime, type Range } from "./zeitraum";

export type Run = (sql: string) => Promise<string[][]>;

export const metrics = { duration: "dur", cpu: "cpu", reads: "reads", executions: "execs" } as const;
export type Metric = keyof typeof metrics;
export const standoutPercent = 20;

export function queryId(value: unknown): string {
    const text = typeof value === "number" ? String(value) : value;
    if (typeof text !== "string" || !/^[1-9]\d{0,18}$/.test(text) || BigInt(text) > 9223372036854775807n) {
        throw new ToolkitError("Ungültige Query-Store-ID.");
    }
    return text;
}

export function num(value: string | undefined) {
    if (value === undefined || value === "" || value === "NULL") return 0;
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
}

const declare = (range: Range) => `SET NOCOUNT ON;
DECLARE @from datetimeoffset(3)=${sqlTime(range.from)}, @to datetimeoffset(3)=${sqlTime(range.to)};`;

const stats = `FROM sys.query_store_runtime_stats rs
JOIN sys.query_store_runtime_stats_interval i ON i.runtime_stats_interval_id=rs.runtime_stats_interval_id
JOIN sys.query_store_plan p ON p.plan_id=rs.plan_id
WHERE i.end_time>@from AND i.start_time<@to`;

const totalDuration = "SUM(rs.avg_duration*rs.count_executions)";
const totalCpu = "SUM(rs.avg_cpu_time*rs.count_executions)";
const totalReads = "SUM(rs.avg_logical_io_reads*rs.count_executions)";
const maxDuration = "MAX(rs.max_duration)";
const failedExecutions = "SUM(CASE WHEN rs.execution_type<>0 THEN rs.count_executions ELSE 0 END)";

const utc = (column: string) => `CONVERT(nvarchar(19),CONVERT(datetime2(0),SWITCHOFFSET(${column},'+00:00')),126)+N'Z'`;
const objectName = `COALESCE(QUOTENAME(OBJECT_SCHEMA_NAME(q.object_id))+N'.'+QUOTENAME(OBJECT_NAME(q.object_id)),N'')`;
export const previewLength = 3000;
const textStart = `N'|'+LEFT(t.query_sql_text,${previewLength + 1})+N'|'`;
const queryJoin = `JOIN sys.query_store_query q ON q.query_id=x.query_id
JOIN sys.query_store_query_text t ON t.query_text_id=q.query_text_id`;

export function topQueriesSql(range: Range, metric: unknown) {
    if (typeof metric !== "string" || !(metric in metrics)) throw new ToolkitError("Unbekannte Metrik.");
    return `${declare(range)}
WITH x AS (SELECT p.query_id, SUM(rs.count_executions) AS execs,
 ${totalDuration}/1000.0 AS dur, ${totalCpu}/1000.0 AS cpu,
 ${totalReads} AS reads, ${maxDuration}/1000.0 AS maxdur,
 COUNT(DISTINCT rs.plan_id) AS plans, ${failedExecutions} AS failed
 ${stats} GROUP BY p.query_id)
SELECT TOP (50) x.query_id, ${objectName}, ${textStart}, x.execs, CAST(x.dur AS decimal(19,1)),
 CAST(x.dur/NULLIF(x.execs,0) AS decimal(19,2)), CAST(x.maxdur AS decimal(19,1)), CAST(x.cpu AS decimal(19,1)),
 CAST(x.reads AS decimal(19,0)), x.plans, x.failed,
 CASE WHEN 100.0*x.dur/NULLIF(SUM(x.dur) OVER (),0)>=${standoutPercent} THEN 1 ELSE 0 END
FROM x ${queryJoin}
ORDER BY x.${metrics[metric as Metric]} DESC`;
}

export function timelineSql(range: Range) {
    return `${declare(range)}
SELECT ${utc("i.start_time")}, SUM(rs.count_executions),
 CAST(SUM(rs.avg_duration*rs.count_executions)/1000.0 AS decimal(19,1)), CAST(SUM(rs.avg_cpu_time*rs.count_executions)/1000.0 AS decimal(19,1))
${stats} GROUP BY i.start_time ORDER BY i.start_time`;
}

export function waitsSql(range: Range) {
    return `${declare(range)}
SELECT w.wait_category_desc, CAST(SUM(w.total_query_wait_time_ms) AS bigint)
FROM sys.query_store_wait_stats w
JOIN sys.query_store_runtime_stats_interval i ON i.runtime_stats_interval_id=w.runtime_stats_interval_id
WHERE i.end_time>@from AND i.start_time<@to AND w.wait_category_desc<>N'Idle'
GROUP BY w.wait_category_desc HAVING SUM(w.total_query_wait_time_ms)>0 ORDER BY 2 DESC`;
}

export function regressionsSql(range: Range) {
    return `${declare(range)}
DECLARE @mid datetimeoffset(3)=DATEADD(second,DATEDIFF(second,@from,@to)/2,@from);
WITH h AS (SELECT p.query_id, CASE WHEN i.start_time>=@mid THEN 1 ELSE 0 END AS recent,
 SUM(rs.count_executions) AS execs, SUM(rs.avg_duration*rs.count_executions) AS dur, COUNT(DISTINCT rs.plan_id) AS plans
 ${stats} GROUP BY p.query_id, CASE WHEN i.start_time>=@mid THEN 1 ELSE 0 END),
x AS (SELECT o.query_id, o.execs AS oe, o.dur/o.execs AS oavg, n.execs AS ne, n.dur/n.execs AS navg,
 (SELECT COUNT(DISTINCT rs.plan_id) ${stats} AND p.query_id=o.query_id) AS plans
 FROM h o JOIN h n ON n.query_id=o.query_id AND o.recent=0 AND n.recent=1
 WHERE o.execs>=3 AND n.execs>=3 AND o.execs+n.execs>=10 AND o.dur>0)
SELECT TOP (25) x.query_id, ${objectName}, ${textStart}, x.oe, CAST(x.oavg/1000 AS decimal(19,2)), x.ne,
 CAST(x.navg/1000 AS decimal(19,2)),  CAST(x.navg/x.oavg AS decimal(19,2)), CAST((x.navg-x.oavg)*x.ne/1000 AS decimal(19,1)), x.plans,
 COUNT(*) OVER ()
FROM x ${queryJoin}
WHERE x.navg>=2*x.oavg ORDER BY (x.navg-x.oavg)*x.ne DESC`;
}

export function queryInfoSql(id: string) {
    return `SELECT q.query_id, ${objectName}, (SELECT COUNT(*) FROM sys.query_store_plan p WHERE p.query_id=q.query_id)
FROM sys.query_store_query q WHERE q.query_id=${queryId(id)}`;
}

const executedPlans = (id: string) => `${stats} AND p.query_id=${queryId(id)} AND rs.count_executions>0`;

export function plansSql(range: Range, id: string) {
    return `${declare(range)}
SELECT p.plan_id, CASE WHEN p.is_forced_plan=1 THEN N'ja' ELSE N'' END, SUM(rs.count_executions),
 CAST(${totalDuration}/SUM(rs.count_executions)/1000.0 AS decimal(19,2)),
 CAST(${totalCpu}/SUM(rs.count_executions)/1000.0 AS decimal(19,2)),
 ${utc("MAX(rs.last_execution_time)")}
${executedPlans(id)}
GROUP BY p.plan_id, p.is_forced_plan ORDER BY MAX(rs.last_execution_time) DESC, p.plan_id`;
}

export function setPlanForcedSql(database: string, query: unknown, plan: unknown, force: boolean) {
    const queryKey = queryId(query), planKey = queryId(plan);
    const target = `query_id=${queryKey} AND plan_id=${planKey}`;
    const procedure = force ? "sp_query_store_force_plan" : "sp_query_store_unforce_plan";
    return `SET NOCOUNT ON;
IF ISNULL(DB_ID(${nameLiteral(database)}),-1)<>DB_ID()
BEGIN
 SELECT N'wrongDatabase';
 RETURN;
END;
IF NOT EXISTS (SELECT 1 FROM sys.query_store_plan WHERE ${target} AND is_forced_plan=${force ? 0 : 1})
BEGIN
 SELECT N'missingPlan';
 RETURN;
END;
IF NOT EXISTS (SELECT 1 FROM sys.database_query_store_options WHERE actual_state_desc=N'READ_WRITE')
BEGIN
 SELECT N'notWritable';
 RETURN;
END;
DECLARE @rc int;
EXEC @rc=sys.${procedure} @query_id=${queryKey}, @plan_id=${planKey};
IF @rc=0 AND EXISTS (SELECT 1 FROM sys.query_store_plan WHERE ${target} AND is_forced_plan=${force ? 1 : 0})
 SELECT N'updated';`;
}

export function historySql(range: Range, id: string) {
    return `${declare(range)}
SELECT rs.plan_id, ${utc("i.start_time")}, SUM(rs.count_executions),
 CAST(${totalDuration}/NULLIF(SUM(rs.count_executions),0)/1000.0 AS decimal(19,2)),
 CAST(${totalDuration}/1000.0 AS decimal(19,1)), CAST(${maxDuration}/1000.0 AS decimal(19,1)),
 CAST(${totalCpu}/1000.0 AS decimal(19,1)), CAST(${totalReads} AS decimal(19,0)), ${failedExecutions},
 CAST(${totalCpu}/NULLIF(SUM(rs.count_executions),0)/1000.0 AS decimal(19,2))
${executedPlans(id)}
GROUP BY rs.plan_id, i.start_time ORDER BY i.start_time, rs.plan_id`;
}

// Long values are returned in pipe-framed chunks so that leading or trailing blanks survive display formatting.
function chunksSql(expression: string) {
    return `SET NOCOUNT ON;
DECLARE @t nvarchar(max)=(${expression});
SELECT N'|'+SUBSTRING(@t,n*4000+1,4000)+N'|' FROM (
 SELECT TOP (COALESCE(CAST(CEILING(DATALENGTH(@t)/8000.0) AS int),0)) ROW_NUMBER() OVER (ORDER BY (SELECT NULL))-1 AS n
 FROM sys.all_columns a CROSS JOIN sys.all_columns b) c ORDER BY n`;
}

export function joinChunks(rows: string[][]) {
    return rows.map(([chunk]) => {
        if (!chunk.startsWith("|") || !chunk.endsWith("|") || chunk.length < 2) throw new ToolkitError("Text konnte nicht vollständig gelesen werden.");
        return chunk.slice(1, -1);
    }).join("");
}

export function queryTextSql(id: string) {
    return chunksSql(`SELECT t.query_sql_text FROM sys.query_store_query q
JOIN sys.query_store_query_text t ON t.query_text_id=q.query_text_id WHERE q.query_id=${queryId(id)}`);
}

export function planXmlSql(id: string, plan: string) {
    return chunksSql(`SELECT p.query_plan FROM sys.query_store_plan p WHERE p.plan_id=${queryId(plan)} AND p.query_id=${queryId(id)}`);
}

export function missingIndexFragmentsSql(id: string) {
    return `SELECT TOP (20) p.plan_id, N'|'+SUBSTRING(p.query_plan,x.s,x.e-x.s+17)+N'|'
FROM sys.query_store_plan p
CROSS APPLY (SELECT CHARINDEX(N'<MissingIndexes>',p.query_plan) AS s, CHARINDEX(N'</MissingIndexes>',p.query_plan) AS e) x
WHERE p.query_id=${queryId(id)} AND x.s>0 AND x.e>x.s AND x.e-x.s<30000
ORDER BY p.last_execution_time DESC`;
}
