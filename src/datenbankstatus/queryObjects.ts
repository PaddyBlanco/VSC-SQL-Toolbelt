import { sourceAt, type SqlSource } from "../editor/sources";
import { keyword, symbol, tokens, type Token } from "../editor/tokens";
import { nameLiteral } from "../mssql/columns";
import { ToolkitError } from "../mssql/connection";
import type { Run } from "./queryStore";

type Kind = "table" | "function" | "procedure";
interface Reference extends SqlSource { kind: Kind }

const source = new Set(["FROM", "JOIN", "APPLY", "USING", ","]);
const target = new Set(["INTO", "INSERT", "UPDATE", "DELETE", "MERGE"]);
const endFrom = new Set(["SELECT", "WHERE", "GROUP", "ORDER", "HAVING", "UNION", "EXCEPT", "INTERSECT", "OPTION", "SET", "VALUES", "OUTPUT"]);

function cteName(ts: Token[], start: number) {
    const item = sourceAt(ts, start, false);
    if (!item || item.source.schema) return;
    let i = item.index;
    if (symbol(ts[i], "(")) {
        i++;
        while (ts[i] && (ts[i].kind !== "other" || symbol(ts[i], ","))) i++;
        if (!symbol(ts[i++], ")")) return;
    }
    if (keyword(ts[i]) === "AS" && symbol(ts[i + 1], "(")) return item.source.name.toUpperCase();
}

function references(sql: string): Reference[] {
    const ts = tokens(sql);
    const result: Reference[] = [];
    const ctes = new Set<string>();
    let depth = 0;
    const from = [false];
    for (let i = 0; i < ts.length; i++) {
        const current = keyword(ts[i]);
        if (symbol(ts[i], "(")) { from[++depth] = false; continue; }
        if (symbol(ts[i], ")")) { depth = Math.max(0, depth - 1); continue; }
        if (symbol(ts[i], ";")) { ctes.clear(); from[depth] = false; continue; }
        if (current === "WITH" || (ctes.size && symbol(ts[i], ","))) {
            const cte = cteName(ts, i + 1);
            if (cte) ctes.add(cte);
        }
        if (current === "FROM") from[depth] = true;
        else if (endFrom.has(current)) from[depth] = false;
        if (symbol(ts[i - 1], ".") || symbol(ts[i - 1], "@") || symbol(ts[i - 1], "#")) continue;
        let context = keyword(ts[i - 1]);
        if (from[depth] && symbol(ts[i - 1], ",")) context = ",";
        if (symbol(ts[i - 1], "=") && symbol(ts[i - 3], "@")) context = keyword(ts[i - 4]);
        const item = sourceAt(ts, i, false);
        if (!item) continue;
        const { schema, name, database } = item.source;
        if ([schema, name, database].some(part => part !== undefined && (part.length > 128 || !part.length)) ||
            name.startsWith("#") || name.startsWith("@")) continue;
        const call = symbol(ts[item.index], "(");
        let kind: Kind;
        if (context === "EXEC" || context === "EXECUTE") kind = "procedure";
        else if (target.has(context) && (schema || !ctes.has(name.toUpperCase()) && context !== "UPDATE")) kind = "table";
        else if (call && !target.has(context) && (schema || source.has(context))) kind = "function";
        else if (source.has(context) && (schema || !ctes.has(name.toUpperCase()))) kind = "table";
        else continue;
        result.push({ schema, name, database, kind });
    }
    return result;
}

export interface QueryObject { name: string; kind: Kind }

export async function queryObjects(run: Run, rows: string[][]) {
    const candidates: Reference[] = [];
    const keys = new Map<string, number>();
    const links = rows.map(([id, owner, sql]) => ({
        id, owner,
        candidates: references(sql).flatMap(ref => {
            const key = JSON.stringify(ref);
            const existing = keys.get(key);
            if (existing !== undefined) return [existing];
            if (candidates.length >= 500) return [];
            const index = candidates.push(ref) - 1;
            keys.set(key, index);
            return [index];
        })
    }));
    if (!candidates.length) return {};
    const literal = (value?: string) => value === undefined ? "NULL" : nameLiteral(value);
    const values = candidates.map(({ kind, schema, name, database }, index) =>
        `(${index},'${kind}',${literal(schema)},${literal(name)},${literal(database)})`).join(",\n");
    const objects = new Map<number, string>();
    const resolved = await run(`SELECT v.id, MIN(QUOTENAME(s.name)+N'.'+QUOTENAME(o.name))
FROM (VALUES ${values}) v(id,kind,schema_name,object_name,database_name)
JOIN sys.objects o ON o.name=v.object_name
JOIN sys.schemas s ON s.schema_id=o.schema_id AND (v.schema_name IS NULL OR s.name=v.schema_name)
WHERE (v.database_name IS NULL OR DB_ID(v.database_name)=DB_ID())
 AND ((v.kind='table' AND o.type IN ('U','ET')) OR (v.kind='function' AND o.type IN ('FN','IF','TF','FS','FT','AF'))
 OR (v.kind='procedure' AND o.type IN ('P','PC','RF','X')))
GROUP BY v.id HAVING COUNT(*)=1`);
    for (const [index, name] of resolved) {
        const id = Number(index);
        if (!Number.isInteger(id) || !candidates[id] || !name) throw new ToolkitError("Query-Objekte konnten nicht vollständig gelesen werden.");
        objects.set(id, name);
    }
    return Object.fromEntries(links.map(({ id, owner, candidates: ids }) => {
        const found = new Map<string, QueryObject>();
        for (const index of ids) {
            const name = objects.get(index);
            if (name && name !== owner) found.set(name, { name, kind: candidates[index].kind });
        }
        return [id, [...found.values()]];
    }));
}
