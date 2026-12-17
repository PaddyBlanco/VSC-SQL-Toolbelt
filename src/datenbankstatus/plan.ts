export interface MissingIndex {
    impact: number;
    table: string;
    database?: string;
    equality: string[];
    inequality: string[];
    include: string[];
}

const quoted = /^\[(?:[^\]]|\]\])+\]$/;

function decode(text: string) {
    return text.replace(/&(lt|gt|quot|apos|amp|#\d+|#x[\da-f]+);/gi, (_, entity: string) => {
        const named: Record<string, string> = { lt: "<", gt: ">", quot: "\"", apos: "'", amp: "&" };
        if (named[entity.toLowerCase()]) return named[entity.toLowerCase()];
        const code = entity[1].toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
        return String.fromCodePoint(code);
    });
}

function attribute(tag: string, name: string) {
    const match = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
    return match ? decode(match[1]) : undefined;
}

// Reads the <MissingIndexes> element of a showplan.
export function missingIndexes(xml: string): MissingIndex[] {
    const result: MissingIndex[] = [];
    for (const group of xml.matchAll(/<MissingIndexGroup\b([^>]*)>([\s\S]*?)<\/MissingIndexGroup>/g)) {
        const impact = Number(attribute(group[1], "Impact"));
        for (const index of group[2].matchAll(/<MissingIndex\b([^>]*)>([\s\S]*?)<\/MissingIndex>/g)) {
            const schema = attribute(index[1], "Schema"), table = attribute(index[1], "Table"), database = attribute(index[1], "Database");
            if (!schema || !table || !quoted.test(schema) || !quoted.test(table)) continue;
            if (database !== undefined && !quoted.test(database)) continue;
            const entry: MissingIndex = { impact: Number.isFinite(impact) ? impact : 0, table: schema + "." + table,
                ...(database ? { database: unquote(database) } : {}), equality: [], inequality: [], include: [] };
            for (const columns of index[2].matchAll(/<ColumnGroup\b([^>]*)>([\s\S]*?)<\/ColumnGroup>/g)) {
                const usage = attribute(columns[1], "Usage");
                const target = usage === "EQUALITY" ? entry.equality : usage === "INEQUALITY" ? entry.inequality : usage === "INCLUDE" ? entry.include : undefined;
                if (!target) continue;
                for (const column of columns[2].matchAll(/<Column\b([^>]*?)\/?>/g)) {
                    const name = attribute(column[1], "Name");
                    if (name && quoted.test(name)) target.push(name);
                }
            }
            if (entry.equality.length + entry.inequality.length) result.push(entry);
        }
    }
    return result;
}

function unquote(name: string) {
    return name.slice(1, -1).replaceAll("]]", "]");
}

export function indexName(table: string, keys: string[]) {
    const base = ["IX", unquote(table.slice(table.indexOf("].[") + 2)), ...keys.map(unquote)].join("_").replace(/[^\p{L}\p{N}_]/gu, "_");
    return "[" + base.slice(0, 128).replaceAll("]", "]]") + "]";
}

export function createIndexScript(index: MissingIndex, note: string) {
    const keys = [...index.equality, ...index.inequality];
    const include = index.include.length ? `\n    INCLUDE (${index.include.join(", ")})` : "";
    const table = index.database ? `[${index.database.replaceAll("]", "]]")}].${index.table}` : index.table;
    return `-- ${note}\nCREATE NONCLUSTERED INDEX ${indexName(index.table, keys)}\n    ON ${table} (${keys.join(", ")})${include};`;
}

export function uniqueIndexes(indexes: MissingIndex[]) {
    const seen = new Map<string, MissingIndex>();
    for (const index of indexes) {
        const key = JSON.stringify([index.database, index.table, index.equality, index.inequality, index.include]);
        const known = seen.get(key);
        if (!known || known.impact < index.impact) seen.set(key, index);
    }
    return [...seen.values()].sort((a, b) => b.impact - a.impact);
}
