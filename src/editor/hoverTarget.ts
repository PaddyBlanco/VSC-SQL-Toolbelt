import { batchEnd, databaseContext } from "./databaseContext";
import { sourceAt } from "./sources";
import { keyword, symbol, tokens } from "./tokens";

export function hoverTarget(text: string, offset: number) {
    if (text.length > 131072) return;
    const all = tokens(text);
    const hit = all.findIndex(t => t.start <= offset && offset < t.end);
    if (hit < 0 || all[hit].kind === "other") return;
    const context = databaseContext(text, all, offset);
    if (!context) return;
    let start = hit;
    while (start >= 2 && symbol(all[start - 1], ".")) start -= 2;
    if (start < 0 || symbol(all[start - 1], ".") || symbol(all[start - 1], "@") || symbol(all[start - 1], "#")) return;
    const target = sourceAt(all, start, false);
    if (!target || symbol(all[target.index], ".") || hit >= target.index || /^[#@]/.test(target.source.name)) return;
    const word = keyword(all[start - 1]);
    const procedureHeader = (word === "PROCEDURE" || word === "PROC") && ["CREATE", "ALTER"].includes(keyword(all[start - 2]));
    const call = target.source.schema && symbol(all[target.index], "(");
    if (!procedureHeader && !call && !["FROM", "JOIN", "UPDATE", "INTO", "EXEC", "EXECUTE"].includes(word)) return;
    if (!target.source.schema) {
        // A CTE or UPDATE alias can shadow a catalog object with the same name.
        let first = start;
        while (first && !symbol(all[first - 1], ";") && !batchEnd(text, all[first - 1])) first--;
        if (word === "UPDATE" || all.slice(first, start).some(t => keyword(t) === "WITH")) return;
    }
    return { database: target.source.database ?? context.database, source: target.source, procedureHeader,
        start: all[start].start, end: all[target.index - 1].end };
}
