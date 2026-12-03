const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

test("Hover öffnet nur das aufgelöste Objekt und lädt jeden Tab auf seinem ursprünglichen Profil", async () => {
    const db = { profile: "Demo A", name: "Katalog" };
    let sql = "USE AndererKatalog\nSELECT * FROM [archiv].[dbo].[Buch]";
    const document = { version: 1, lineCount: 1, getText: () => sql, offsetAt: x => x, positionAt: x => x,
        lineAt: () => ({ range: { end: sql.length } }) };
    const editor = { document };
    const event = () => ({ dispose() {} });
    const messages = [];
    const tabs = [];
    let objectType = "Table", description = "Erste *Zeile*\n[Beispiel]", writes = 0, rejectWrite = false;
    let hover, command, receive, disposed, sessionChanged;
    const panel = { webview: { onDidReceiveMessage: fn => { receive = fn; return event(); },
        postMessage: async m => { messages.push(m); return true; } },
        onDidDispose: event, dispose: () => { disposed = true; } };
    let panels = 0, profile = db.profile;
    const api = { authenticationProviderId: "fixture", onDidChangeActiveEditorConnection: event,
        getActiveEditorConnectionId: async () => profile, getActiveDatabase: async () => db.name,
        connect: async (_, p, name) => { assert.equal(p, db.profile); assert.ok(["archiv", "Archiv"].includes(name)); return "temp"; },
        disconnect: async () => {}, executeSimpleQuery: async (_, uri, q) => {
            assert.equal(uri, "temp");
            let values;
            if (q.startsWith("SELECT DB_NAME() WHERE DB_ID()")) values = ["Archiv"];
            else if (q.startsWith("SELECT DB_NAME(), o.object_id")) values = ["Archiv", "12", "dbo", "Buch", objectType, description];
            else if (q.startsWith("SELECT DB_NAME(), SCHEMA_NAME")) values = ["Archiv", "dbo", "Buch"];
            else if (q.startsWith("SET NOCOUNT ON;")) {
                writes++;
                if (rejectWrite) throw new Error("Provider detail");
                const hex = q.match(/@next nvarchar\(3750\)=CONVERT\(nvarchar\(3750\),0x([a-f0-9]*)\)/)[1];
                description = Buffer.from(hex, "hex").toString("utf16le");
                values = ["saved"];
            } else { tabs.push(q); values = q.includes("N'Beschreibung'") ? ["Beschreibung", description] : ["Test", "<Beispiel>"]; }
            return { rows: [values.map(displayValue => ({ displayValue }))] };
        }, scriptObject: async (_t, _u, operation) => { assert.equal(operation, 1); return "CREATE TABLE [dbo].[Buch](Id int);"; } };
    const vscode = {
        window: { activeTextEditor: editor, onDidChangeActiveTextEditor: event,
            createWebviewPanel: (_type, title, _col, options) => {
                assert.equal(title, "dbo.Buch"); assert.deepEqual(options.localResourceRoots, []);
                panels++; return panel;
            } },
        authentication: { onDidChangeSessions: fn => { sessionChanged = fn; return event(); }, getSession: async () => ({ accessToken: "fixture" }) },
        languages: { registerHoverProvider: (_selector, fn) => { hover = fn.provideHover; return event(); } },
        commands: { registerCommand: (_name, fn) => { command = fn; return event(); } },
        Hover: class { constructor(contents) { this.contents = contents; } },
        Range: class {}, MarkdownString: class {
            constructor(value) { this.value = value; }
            appendText(text) { this.plainText = text; return this; }
        }, ViewColumn: { Beside: 2 }
    };
    const original = Module._load;
    let registerInspector;
    try {
        Module._load = function(name, ...args) { return name === "vscode" ? vscode : original.call(this, name, ...args); };
        ({ registerInspector } = require("../out/editor/inspector"));
    } finally { Module._load = original; }
    const bind = registerInspector({ subscriptions: [] });
    bind({ db, api });
    const get = async () => {
        const h = await hover(document, sql.indexOf("Buch"), { isCancellationRequested: false });
        assert.equal(h.contents[0].value, objectType + " · dbo.Buch");
        if (description) {
            assert.equal(h.contents[1].plainText, description);
            assert.equal(h.contents[1].isTrusted, undefined);
        } else assert.equal(h.contents.length, 2);
        const link = h.contents.at(-1);
        assert.deepEqual(link.isTrusted.enabledCommands, ["sqlToolbelt.showDetails"]);
        return JSON.parse(decodeURIComponent(link.value.match(/\?([^)]*)\)$/)[1]))[0];
    };
    const first = await get();
    await command("unbekannt");
    profile = "Demo B";
    await command(first);
    assert.equal(panels, 0);
    profile = db.profile;
    const second = await get();
    document.version++;
    await command(second);
    assert.equal(panels, 0);
    await command(await get());
    assert.equal(panels, 1);
    for (const [i, tab] of ["properties", "indexes", "dependencies", "create"].entries()) {
        await receive({ action: "load", tab, request: i + 1 });
        assert.equal(messages.at(-1).tab, tab);
        assert.equal(messages.at(-1).error, undefined);
    }
    assert.match(messages.at(-1).sql, /CREATE TABLE/);
    assert.match(messages.at(-1).sql, /^USE \[Archiv\]/);
    assert.equal(tabs.length, 3);
    const preview = messages.at(-1).sql;
    const inserted = [];
    const target = { document: { isUntitled: true, version: 1, languageId: "sql", getText: () => "" },
        edit: async fn => { fn({ insert: (_, text) => inserted.push(text) }); return true; } };
    vscode.extensions = { getExtension: () => ({ activate: async () => ({ getSharedConnectionsApi: () => api }) }) };
    vscode.workspace = { textDocuments: [document], onDidChangeTextDocument: event, onDidCloseTextDocument: event,
        openTextDocument: async () => target.document };
    vscode.Position = class {};
    vscode.ProgressLocation = { Notification: 15 };
    vscode.window.showTextDocument = async () => (vscode.window.activeTextEditor = target);
    vscode.window.withProgress = (_, fn) => fn({}, { isCancellationRequested: false, onCancellationRequested: event });
    api.getActiveDatabase = async () => "Archiv";
    await receive({ action: "open", tab: "create", request: 3 });
    assert.deepEqual(inserted, []);
    await receive({ action: "open", tab: "create", request: 4, sql: "Text aus der Webview ignorieren" });
    assert.deepEqual(inserted, [preview]);
    await receive({ action: "load", tab: "other", request: 10 });
    assert.equal(messages.length, 4);
    await receive({ action: "saveDescription", tab: "properties", request: 1, value: "alt" });
    assert.equal(writes, 0);
    await receive({ action: "load", tab: "properties", request: 5 });
    await receive({ action: "saveDescription", tab: "properties", request: 5, value: {} });
    assert.equal(writes, 0);
    rejectWrite = true;
    const save = value => receive({ action: "saveDescription", tab: "properties", request: 5, value, schema: "Fremd", name: "Anderes" });
    await save("Neu");
    assert.match(messages.at(-1).saveError, /Berechtigung|berechtigung/);
    assert.doesNotMatch(messages.at(-1).saveError, /Provider detail/);
    rejectWrite = false;
    await save("Neue Beschreibung");
    assert.equal(messages.at(-1).saved, true);
    assert.equal(description, "Neue Beschreibung");
    vscode.window.activeTextEditor = editor;
    api.getActiveDatabase = async () => db.name;
    await get();
    await save("");
    await get();
    assert.equal(writes, 3);
    bind();
    assert.ok(!disposed);
    sessionChanged({ provider: { id: api.authenticationProviderId } });
    assert.ok(disposed);

    sql = "USE archiv\nGO\nCREATE PROCEDURE [dbo].[Buch] @Id int AS SELECT @Id";
    document.version++;
    bind({ db, api });
    assert.equal(await hover(document, sql.indexOf("Buch"), { isCancellationRequested: false }), undefined);
    objectType = "StoredProcedure";
    await command(await get());
    assert.equal(panels, 2);
    await receive({ action: "load", tab: "properties", request: 1 });
    assert.ok(messages.at(-1).rows);
    assert.equal(messages.at(-1).error, undefined);
});
