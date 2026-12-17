// Copies browser assets for webviews next to the compiled extension.
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const target = path.join(root, "out", "media");
fs.mkdirSync(target, { recursive: true });
fs.copyFileSync(path.join(root, "node_modules", "chart.js", "dist", "chart.umd.min.js"), path.join(target, "chart.umd.min.js"));
fs.copyFileSync(path.join(root, "node_modules", "chart.js", "LICENSE.md"), path.join(target, "chart.js.LICENSE"));
fs.copyFileSync(path.join(root, "node_modules", "@kurkle", "color", "LICENSE"), path.join(target, "kurkle-color.LICENSE"));
fs.copyFileSync(path.join(root, "node_modules", "sql-formatter", "dist", "sql-formatter.min.js"), path.join(target, "sql-formatter.min.js"));
fs.copyFileSync(path.join(root, "node_modules", "sql-formatter", "LICENSE"), path.join(target, "sql-formatter.LICENSE"));
