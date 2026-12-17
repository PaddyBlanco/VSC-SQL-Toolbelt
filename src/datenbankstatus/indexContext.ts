import { nameLiteral, unicodeBinary } from "../mssql/columns";
import { ToolkitError } from "../mssql/connection";
import type { Run } from "./queryStore";
import type { Script } from "./sections";

export async function indexScriptWithContext(run: Run, database: string, { sql, index }: Script) {
    const lines = await existingIndexes(run, database, index);
    return sql + "\n\n" + lines.join("\n").split(/\r\n|[\r\n\u0085\u2028\u2029]/).map(line => line ? "-- " + line : "--").join("\n") + "\n";
}

export async function existingIndexes(run: Run, database: string, index: Script["index"]) {
    const target = index.database ?? database;
    const rows = await run(`SET NOCOUNT ON;
DECLARE @id int=OBJECT_ID(CONVERT(nvarchar(517),${unicodeBinary(index.table)}));
SELECT CASE WHEN ISNULL(DB_ID(${nameLiteral(database)}),-1)<>DB_ID()
  OR ISNULL(DB_ID(${nameLiteral(target)}),-1)<>DB_ID() THEN N'wrongDatabase'
 WHEN @id IS NULL THEN N'missingObject' ELSE N'ok' END,
 COALESCE(CONVERT(nvarchar(10),i.index_id),N''), COALESCE(QUOTENAME(i.name),N''),
 COALESCE(i.type_desc,N''), CONVERT(int,i.is_unique), CONVERT(int,i.is_primary_key),
 CONVERT(int,i.is_unique_constraint), CONVERT(int,i.is_disabled), COALESCE(i.filter_definition,N''),
 COALESCE(QUOTENAME(c.name),N''), COALESCE(ic.key_ordinal,0), CONVERT(int,ic.is_descending_key),
 CONVERT(int,ic.is_included_column), CASE WHEN i.type IN (1,2) AND i.data_space_id<>0 AND i.is_disabled=0 THEN 1 ELSE 0 END,
 CONVERT(int,i.has_filter)
FROM (VALUES (1)) AS marker(n)
LEFT JOIN sys.indexes i ON i.object_id=@id AND i.index_id>0 AND i.is_hypothetical=0
LEFT JOIN sys.index_columns ic ON ic.object_id=i.object_id AND ic.index_id=i.index_id
LEFT JOIN sys.columns c ON c.object_id=ic.object_id AND c.column_id=ic.column_id
ORDER BY i.index_id, ic.is_included_column, ic.key_ordinal, ic.index_column_id;`);
    const status = rows[0]?.[0];
    if (status === "wrongDatabase") throw new ToolkitError(`Indexbestand nicht verfügbar: Andere Zieldatenbank (${target}).`);
    if (status !== "ok") throw new ToolkitError("Indexbestand nicht verfügbar. Zielobjekt und Leserechte prüfen.");
    const groups = new Map<string, { lines: string[]; keys: string[]; includes: string[]; other: string[]; alter?: string }>();
    for (const [, id, name, type, unique, primary, constraint, disabled, filter, column, ordinal, descending, included, rebuild, hasFilter] of rows) {
        if (!id) continue;
        let entry = groups.get(id);
        if (!entry) {
            const flags = [unique === "1" && "UNIQUE", primary === "1" && "PRIMARY KEY",
                constraint === "1" && "UNIQUE CONSTRAINT", disabled === "1" && "deaktiviert"].filter(Boolean);
            entry = { lines: [`${name} (${[type, ...flags].join(", ")})`], keys: [], includes: [], other: [] };
            if (hasFilter === "1") entry.lines.push(`Filter: ${filter || "nicht sichtbar"}`);
            if (rebuild === "1") entry.alter = `ALTER INDEX ${name} ON ${index.table} REBUILD;`;
            groups.set(id, entry);
        }
        if (!column) continue;
        if (Number(ordinal) > 0) entry.keys.push(`${column} ${descending === "1" ? "DESC" : "ASC"}`);
        else if (included === "1") entry.includes.push(column);
        else entry.other.push(column);
    }
    const lines = ["Vorhandene Indizes (Katalog, nur zum Vergleich)",
        "ALTER INDEX ... REBUILD dient nur der Wartung; Schlüssel und INCLUDE werden damit nicht geändert."];
    if (!groups.size) lines.push("Keine vorhandenen Indizes im Katalog sichtbar.");
    for (const { lines: heading, keys, includes, other, alter } of groups.values()) {
        lines.push("", ...heading);
        if (keys.length) lines.push("Schlüssel: " + keys.join(", "));
        if (includes.length) lines.push("INCLUDE: " + includes.join(", "));
        if (other.length) lines.push("Weitere Spalten: " + other.join(", "));
        if (alter) lines.push(alter);
    }
    return lines;
}
