import * as vscode from "vscode";
import { catalogRows } from "../mssql/catalog";
import { nameLiteral } from "../mssql/columns";
import { ToolkitError, withConnection, type Database, type SharedConnections } from "../mssql/connection";
import { explorerDatabase } from "../mssql/explorerTable";
import { report, session } from "../mssql/session";
import { deliver } from "../objektskripte/destination";
import { indexScriptWithContext } from "./indexContext";
import { statusPage } from "./page";
import { problemContext } from "./problemContext";
import { queryContext } from "./queryContext";
import { joinChunks, planXmlSql, queryId, queryTextSql, setPlanForcedSql, type Run } from "./queryStore";
import { detail, overview, problems, sections, top, type Script, type Section } from "./sections";
import { rangeFor, type Range } from "./zeitraum";

class DatabaseUnreachable extends ToolkitError {}

async function token(api: SharedConnections) {
    const auth = await vscode.authentication.getSession(api.authenticationProviderId, [], { silent: true });
    if (!auth) throw new ToolkitError("MSSQL-Zugriff ist nicht freigegeben.");
    return auth.accessToken;
}

function openPanel(context: vscode.ExtensionContext, api: SharedConnections, db: Database, onDispose: () => void) {
    const media = vscode.Uri.joinPath(context.extensionUri, "out", "media");
    const panel = vscode.window.createWebviewPanel("sqlToolbelt.dbStatus", "Status · " + db.name, vscode.ViewColumn.Active,
        { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [media] });
    const scripts = new Map<string, Script & { section: Section }>();
    const revisions = new Map<Section, number>();
    let disposed = false;
    let changingPlan = false;
    let selectedPlans: { request: number; range: Range; data: Awaited<ReturnType<typeof detail>> } | undefined;
    let loadedProblems: { request: number; range: Range; data: Awaited<ReturnType<typeof problems>> } | undefined;

    async function connected<T>(work: (run: Run) => Promise<T>, checkAvailability = false): Promise<T> {
        const access = await token(api);
        const unreachable = () => new DatabaseUnreachable("Datenbank über dieses Profil nicht erreichbar. Verbindung, Anmeldung und Datenbankstatus prüfen.");
        let opened = false;
        try {
            return await withConnection(api, access, db, async uri => {
                opened = true;
                const run: Run = sql => catalogRows(api, access, uri, sql);
                if (checkAvailability) {
                    const [[status] = []] = await run(`SELECT N'reachable' WHERE DB_ID(${nameLiteral(db.name)})=DB_ID()`)
                        .catch(() => { throw unreachable(); });
                    if (status !== "reachable") throw unreachable();
                }
                return work(run);
            });
        } catch (error) {
            if (checkAvailability && !opened) throw unreachable();
            throw error;
        }
    }

    async function load(message: { section: Section; request: number; range?: Record<string, unknown>; metric?: unknown; queryId?: unknown }) {
        const { section, request } = message;
        const revision = (revisions.get(section) ?? 0) + 1;
        revisions.set(section, revision);
        if (section === "detail") selectedPlans = undefined;
        if (section === "problems") loadedProblems = undefined;
        for (const [key, script] of scripts) if (script.section === section) scripts.delete(key);
        const addScript = (script: Script) => {
            const key = crypto.randomUUID();
            if (!disposed && revisions.get(section) === revision) scripts.set(key, { ...script, section });
            return key;
        };
        let reply: Record<string, unknown>;
        try {
            const range = rangeFor(message.range?.preset, new Date(), message.range);
            const data = await connected<unknown>(async run => {
                switch (section) {
                    case "overview": return overview(run, range);
                    case "top": return top(run, range, message.metric);
                    case "problems": {
                        const data = await problems(run, range, addScript);
                        if (!disposed && revisions.get(section) === revision) loadedProblems = { request, range, data };
                        return data;
                    }
                    case "detail": {
                        const data = await detail(run, range, message.queryId, addScript);
                        if (!disposed && revisions.get(section) === revision) selectedPlans = { request, range, data };
                        return data;
                    }
                }
            }, section === "overview");
            reply = { section, request, data };
        } catch (error) {
            reply = { section, request, unreachable: error instanceof DatabaseUnreachable,
                error: error instanceof ToolkitError ? error.message : "Abfrage fehlgeschlagen. Verbindung und Leserechte prüfen." };
        }
        if (!disposed && revisions.get(section) === revision) await panel.webview.postMessage(reply);
    }

    async function openText(id: string) {
        const text = await connected(async run => joinChunks(await run(queryTextSql(id))));
        await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ language: "sql", content: text }), { preview: false });
    }

    async function openPlan(id: string, plan: string) {
        const xml = await connected(async run => joinChunks(await run(planXmlSql(id, plan))));
        if (!xml) throw new ToolkitError("Plan nicht gefunden.");
        const folder = vscode.Uri.joinPath(context.globalStorageUri, "plans");
        await vscode.workspace.fs.createDirectory(folder);
        const file = vscode.Uri.joinPath(folder, `${db.name.replace(/[^\p{L}\p{N}_-]/gu, "_")}-query${id}-plan${plan}.sqlplan`);
        await vscode.workspace.fs.writeFile(file, new TextEncoder().encode(xml));
        await vscode.commands.executeCommand("vscode.open", file, vscode.ViewColumn.Beside);
    }

    async function setPlanForced(message: { queryId?: unknown; planId?: unknown; force?: unknown; request?: unknown }) {
        const query = queryId(message.queryId), plan = queryId(message.planId);
        const { force } = message;
        const current = selectedPlans;
        const row = current?.data.plans.find(([id]) => id === plan);
        const stale = "Plan nicht mehr verfügbar oder bereits geändert. Query-Detail bitte aktualisieren.";
        if (!current || current.request !== message.request || current.data.query !== query ||
            typeof force !== "boolean" || row?.[1] !== (force ? "" : "ja")) throw new ToolkitError(stale);
        if (changingPlan) throw new ToolkitError("Eine Planänderung läuft bereits.");
        changingPlan = true;
        try {
            const confirm = force ? "Force Plan" : "Unforce Plan";
            const choice = await vscode.window.showWarningMessage(`${confirm} für Query ${query}, Plan ${plan} in „${db.name}“?`, {
                modal: true,
                detail: force ? "SQL Server soll diesen Plan bei zukünftigen Kompilierungen verwenden." :
                    "SQL Server kann bei zukünftigen Kompilierungen wieder selbst einen Plan wählen."
            }, confirm);
            if (choice !== confirm || disposed) return;
            await connected(async run => {
                if (disposed || selectedPlans !== current) throw new ToolkitError(stale);
                const error = "Planänderung nicht bestätigt. Query Store, Planstatus und ALTER-Berechtigung auf der Datenbank prüfen.";
                const [[status] = []] = await run(setPlanForcedSql(db.name, query, plan, force))
                    .catch(() => { throw new ToolkitError(error); });
                if (status === "wrongDatabase") throw new ToolkitError("Keine Planänderung: Die Verbindung zeigt auf eine andere Datenbank.");
                if (status === "missingPlan") throw new ToolkitError(stale);
                if (status === "notWritable") throw new ToolkitError("Keine Planänderung: Der Query Store ist nicht beschreibbar.");
                if (status !== "updated") throw new ToolkitError(error);
            });
            if (selectedPlans === current) selectedPlans = undefined;
            if (!disposed) void panel.webview.postMessage({ action: "planChanged" });
            void vscode.window.showInformationMessage(force ? `Plan ${plan} wurde erzwungen.` : `Erzwingung für Plan ${plan} wurde aufgehoben.`);
        } finally {
            changingPlan = false;
        }
    }

    const receive = panel.webview.onDidReceiveMessage(async message => {
        if (!message || typeof message !== "object") return;
        try {
            switch (message.action) {
                case "load":
                    if (sections.includes(message.section) && Number.isSafeInteger(message.request)) await load(message);
                    return;
                case "openText":
                    return await openText(queryId(message.queryId));
                case "openPlan":
                    return await openPlan(queryId(message.queryId), queryId(message.planId));
                case "setPlanForced":
                    return await setPlanForced(message);
                case "copyProblemContext": {
                    const current = loadedProblems;
                    if (!current || current.request !== message.request) throw new ToolkitError("Problem-Kontext nicht mehr verfügbar. Bitte Probleme neu laden.");
                    const text = problemContext(db.name, current.range, current.data, key => scripts.get(key)?.sql);
                    try { await vscode.env.clipboard.writeText(text); }
                    catch { throw new ToolkitError("Problem-Kontext konnte nicht in die Zwischenablage kopiert werden."); }
                    void vscode.window.showInformationMessage("Problem-Kontext kopiert. SQL-Ausschnitte und Sitzungsdaten vor dem Teilen prüfen.");
                    return;
                }
                case "copyQueryContext": {
                    const current = selectedPlans;
                    if (!current || current.request !== message.request) throw new ToolkitError("Query-Kontext nicht mehr verfügbar. Query-Detail bitte neu laden.");
                    const text = queryContext(db.name, current.range, current.data);
                    try { await vscode.env.clipboard.writeText(text); }
                    catch { throw new ToolkitError("Query-Kontext konnte nicht in die Zwischenablage kopiert werden."); }
                    void vscode.window.showInformationMessage(`Query-Kontext kopiert (${Math.ceil(text.length / 1024).toLocaleString("de-DE")} KB). SQL-Text und Pläne vor dem Teilen prüfen.`);
                    return;
                }
                case "openScript": {
                    const script = typeof message.script === "string" ? scripts.get(message.script) : undefined;
                    const stale = "Indexvorschlag nicht mehr verfügbar. Liste bitte aktualisieren.";
                    if (!script) throw new ToolkitError(stale);
                    const sql = await connected(run => indexScriptWithContext(run, db.name, script));
                    if (disposed || scripts.get(message.script) !== script) throw new ToolkitError(stale);
                    await deliver("editor", sql, db, script.label);
                    return;
                }
            }
        } catch (error) { report(error); }
    });
    panel.onDidDispose(() => { disposed = true; loadedProblems = undefined; scripts.clear(); receive.dispose(); onDispose(); });
    const nonce = crypto.randomUUID();
    const uri = (file: string) => panel.webview.asWebviewUri(vscode.Uri.joinPath(media, file)).toString();
    panel.webview.html = statusPage({
        nonce, cspSource: panel.webview.cspSource, title: db.name,
        chart: uri("chart.umd.min.js"), formatter: uri("sql-formatter.min.js")
    });
    return panel;
}

export function registerDatenbankstatus(context: vscode.ExtensionContext) {
    const panels = new Map<string, vscode.WebviewPanel>();
    async function show(db: Database) {
        const { api } = await session();
        const key = JSON.stringify([db.profile, db.name]);
        const existing = panels.get(key);
        if (existing) return existing.reveal();
        panels.set(key, openPanel(context, api, db, () => panels.delete(key)));
    }
    context.subscriptions.push(
        vscode.commands.registerCommand("sqlToolbelt.dbStatus", async () => {
            try {
                const { api, token } = await session();
                const [profile, name] = await Promise.all([api.getActiveEditorConnectionId(token), api.getActiveDatabase(token)]);
                if (!profile || !name) throw new ToolkitError("Im SQL-Editor eine gespeicherte MSSQL-Verbindung auswählen.");
                await show({ profile, name });
            } catch (error) { report(error); }
        }),
        vscode.commands.registerCommand("sqlToolbelt.dbStatus.explorer", async node => {
            try { await show(explorerDatabase(node)); } catch (error) { report(error); }
        }),
        { dispose() { for (const panel of [...panels.values()]) panel.dispose(); } }
    );
}
