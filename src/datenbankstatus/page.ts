export interface PageOptions { nonce: string; cspSource: string; chart: string; formatter: string; title: string }

const escape = (text: string) => text.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const sqlLex = /--[^\r\n]*|\/\*|N?'(?:''|[^'])*(?:'|$)|\[(?:\]\]|[^\]])*\]|"(?:""|[^"])*"|[@#\p{L}_][@#$\p{L}\p{N}_]*|0x[\da-f]+|\d+(?:\.\d+)?(?:e[+-]?\d+)?/giu;
const sqlKeywords = "ADD ALL ALTER AND ANY APPLY AS ASC BEGIN BETWEEN BY CASE CAST COLLATE COMMIT CONVERT CREATE CROSS DECLARE DEFAULT DELETE DESC DISTINCT DROP ELSE END EXCEPT EXEC EXECUTE EXISTS FETCH FOR FROM FULL GO GROUP HAVING IF IN INCLUDE INDEX INNER INSERT INTERSECT INTO IS JOIN LEFT LIKE MERGE NONCLUSTERED NOT NULL OFFSET ON OPTION OR ORDER OUTER OUTPUT OVER PARTITION RETURN RIGHT ROLLBACK SELECT SET THEN TOP TRANSACTION TRUNCATE UNION UPDATE USE USING VALUES WHEN WHERE WHILE WITH";

export function statusPage({ nonce, cspSource, chart, formatter, title }: PageOptions) {
    return `<!doctype html><html lang="de"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${cspSource} data:; script-src 'nonce-${nonce}' ${cspSource}; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Datenbankstatus</title>
<style nonce="${nonce}">
body{padding:0 1rem 1rem;color:var(--vscode-editor-foreground);background:var(--vscode-editor-background);font:var(--vscode-font-size) var(--vscode-font-family);--sql-keyword:#d8a4ee}
body.vscode-light,body.vscode-high-contrast-light{--sql-keyword:#742e8e}
header{display:flex;flex-wrap:wrap;align-items:center;gap:.6rem 1rem;padding:.8rem 0}
h1{font-size:1.3em;margin:0}h2{font-size:1.1em;margin:1.4rem 0 .5rem}
select,input,button{font:inherit}
select,input{background:var(--vscode-input-background);color:var(--vscode-input-foreground);border:1px solid var(--vscode-input-border,var(--vscode-panel-border));padding:.2rem}
.action{background:var(--vscode-button-background);color:var(--vscode-button-foreground);border:0;padding:.3rem .7rem;cursor:pointer}
.action:hover{background:var(--vscode-button-hoverBackground)}
.secondary{background:var(--vscode-button-secondaryBackground);color:var(--vscode-button-secondaryForeground)}
.actions{display:flex;gap:.4rem}
.query-heading{display:flex;align-items:center;justify-content:space-between;gap:.6rem}
.query-heading h2{margin:0;overflow-wrap:anywhere}
.copy-context{flex:none;display:grid;place-items:center;width:28px;height:28px;padding:0;border-radius:4px;color:inherit;background:transparent}
.copy-context:hover{background:var(--vscode-toolbar-hoverBackground,var(--vscode-list-hoverBackground))}
.copy-context::before,.copy-context::after{content:"";grid-area:1/1;width:9px;height:11px;border:1.5px solid currentColor;border-radius:2px;transform:translate(2px,2px)}
.copy-context::before{transform:translate(-2px,-2px);clip-path:polygon(0 0,100% 0,100% 3px,3px 3px,3px 100%,0 100%)}
.guide-actions{flex-wrap:wrap}
nav{display:flex;flex-wrap:wrap;gap:.4rem;border-bottom:1px solid var(--vscode-panel-border)}
[role=tab]{color:inherit;background:transparent;border:0;padding:.55rem;cursor:pointer}
[role=tab][aria-selected=true]{border-bottom:2px solid var(--vscode-focusBorder);font-weight:bold}
[role=tab]:disabled{opacity:.5;cursor:default}
button:focus-visible,tr:focus-visible,select:focus-visible,input:focus-visible{outline:2px solid var(--vscode-focusBorder)}
.note,.hint{color:var(--vscode-descriptionForeground)}
.badge{display:inline-block;padding:.15rem .55rem;border-radius:.8rem;font-weight:bold;color:#fff;white-space:nowrap}
.critical{background:var(--vscode-charts-red,#d32f2f)}.warning{background:var(--vscode-charts-orange,#e69500)}
.info{background:var(--vscode-charts-blue,#1e88e5)}.ok{background:var(--vscode-charts-green,#2e7d32)}
.light{font-size:1.15em;padding:.3rem .9rem}
table{border-collapse:collapse;width:100%}
td,th{text-align:left;vertical-align:top;padding:.3rem .6rem;border-bottom:1px solid var(--vscode-panel-border)}
td.n,th.n{text-align:right}
td.n{white-space:nowrap;font-variant-numeric:tabular-nums}
th.n{hyphens:auto}
th[title],.metric-help{cursor:help;text-decoration:underline dotted;text-underline-offset:.18em}
tbody tr.link{cursor:pointer}tbody tr.link:hover{background:var(--vscode-list-hoverBackground)}
.sql{font-family:var(--vscode-editor-font-family);overflow-wrap:anywhere}
td.sql{min-width:10rem;max-width:24rem}
.query-table{border-collapse:separate;border-spacing:0}
.query-table td,.query-table th{padding:.35rem .45rem}
.query-table th:first-child,.query-table td:first-child{position:sticky;left:0;z-index:1;background:var(--vscode-editor-background);white-space:nowrap}
.query-table tr.link:hover td:first-child{background:var(--vscode-list-hoverBackground,var(--vscode-editor-background))}
.query-table td:nth-child(2){min-width:9rem;max-width:15rem}
.query-table td.sql{min-width:clamp(11rem,18vw,20rem);max-width:23rem}
.query-owner,.object-ref{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.object-more summary{cursor:pointer;color:var(--vscode-textLink-foreground)}
.metric{min-width:3.15rem}
.metric progress{display:block;width:100%;height:.3rem;margin-top:.2rem;border:0;appearance:none;overflow:hidden;border-radius:1rem;background:var(--vscode-panel-border,#8884)}
.metric progress::-webkit-progress-bar{background:transparent}
.metric progress::-webkit-progress-value{border-radius:1rem;background:var(--vscode-charts-blue,#589de4)}
.metric-warn progress::-webkit-progress-value{background:var(--vscode-charts-orange,#e69500)}
.metric-flag{color:var(--vscode-editorWarning-foreground,var(--vscode-charts-orange,#e69500));font-weight:bold}
pre{font-family:var(--vscode-editor-font-family);white-space:pre-wrap;overflow-wrap:anywhere;background:var(--vscode-textCodeBlock-background);padding:.6rem;max-height:24rem;overflow:auto}
.query-owner{display:block;color:var(--vscode-textLink-foreground);margin-bottom:.2rem}
.object-ref{display:block;overflow-wrap:anywhere}
.object-dot{display:inline-block;width:.6em;height:.6em;border-radius:50%;margin-right:.45em;background:currentColor}
.object-table{color:var(--vscode-charts-blue,#1e88e5)}
.object-function{color:var(--vscode-charts-green,#2e7d32)}
.object-procedure{color:var(--vscode-charts-orange,#e69500)}
.sql-preview{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;cursor:help}
.sql-preview:focus-visible{outline:2px solid var(--vscode-focusBorder)}
.syntax-keyword{color:var(--sql-keyword);font-weight:bold}
.syntax-string{color:var(--vscode-debugTokenExpression-string,var(--vscode-charts-orange))}
.syntax-number{color:var(--vscode-debugTokenExpression-number,var(--vscode-charts-green))}
.syntax-comment{color:var(--vscode-descriptionForeground);font-style:italic}
.syntax-identifier{color:var(--vscode-symbolIcon-variableForeground,var(--vscode-editor-foreground))}
#sql-tooltip{z-index:2;position:fixed;box-sizing:border-box;width:min(56rem,calc(100vw - 1.5rem));padding:.65rem;
 background:var(--vscode-editorHoverWidget-background);color:var(--vscode-editorHoverWidget-foreground);
 border:1px solid var(--vscode-editorHoverWidget-border,var(--vscode-panel-border));box-shadow:0 3px 12px var(--vscode-widget-shadow)}
#sql-tooltip pre{margin:.4rem 0 0;max-height:min(21rem,45vh)}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(26rem,100%),1fr));gap:1rem}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(13rem,100%),1fr));gap:.6rem}
.kpi{text-align:left;padding:.65rem .8rem}
.kpi strong{display:flex;align-items:center;gap:.45em;font-size:1.5em}
.kpi-mark{display:inline-flex;align-items:center;justify-content:center;width:1.2em;height:1.2em;border:1px solid currentColor;border-radius:50%;font-size:.8em}
.kpi-clear{color:var(--vscode-charts-green,#2e7d32)}
.kpi-attention{color:var(--vscode-charts-orange,#e69500)}
.chart{position:relative;height:18rem}
.scroll{overflow:auto;max-width:100%}
.scroll:focus-visible{outline:2px solid var(--vscode-focusBorder);outline-offset:-2px}
[hidden]{display:none!important}
</style></head><body>
<header>
<h1>${escape(title)}</h1>
<span id="light" class="badge light info" role="status">Lädt …</span>
<label>Zeitraum <select id="preset">
<option value="30m">Letzte 30 min</option><option value="1h">Letzte Stunde</option><option value="4h">Letzte 4 h</option>
<option value="12h">Letzte 12 h</option><option value="24h" selected>Letzte 24 h</option><option value="today">Heute</option>
<option value="yesterday">Gestern</option><option value="7d">Letzte 7 Tage</option><option value="30d">Letzte 30 Tage</option>
<option value="custom">Benutzerdefiniert</option></select></label>
<span id="customRange" hidden><label>von <input id="from" type="datetime-local"></label> <label>bis <input id="to" type="datetime-local"></label></span>
<button id="refresh" class="action">Aktualisieren</button>
<span id="interval" class="hint metric-help" title="Intervalllänge, in der der Query Store Ausführungen zusammenfasst. Die Zeitfilter werten überlappende Intervalle aus."></span>
</header>
<nav role="tablist" aria-label="Datenbankstatus">
<button id="tab-overview" role="tab" data-section="overview" aria-controls="overview">Übersicht</button>
<button id="tab-top" role="tab" data-section="top" aria-controls="top">Top Queries</button>
<button id="tab-problems" role="tab" data-section="problems" aria-controls="problems">Probleme</button>
<button id="tab-detail" role="tab" data-section="detail" aria-controls="detail" disabled>Query-Detail</button>
</nav>
<section id="overview" role="tabpanel" aria-labelledby="tab-overview"><p class="status" role="status"></p><div class="body"></div></section>
<section id="top" role="tabpanel" aria-labelledby="tab-top" hidden>
<p><label>Metrik <select id="metric"><option value="duration">Dauer</option><option value="cpu">CPU</option>
<option value="reads">Logical Reads</option><option value="executions">Ausführungen</option></select></label></p>
<p class="status" role="status"></p><div class="body"></div></section>
<section id="problems" role="tabpanel" aria-labelledby="tab-problems" hidden><p class="status" role="status"></p><div class="body"></div></section>
<section id="detail" role="tabpanel" aria-labelledby="tab-detail" hidden><p class="status" role="status"></p><div class="body"></div></section>
<div id="sql-tooltip" role="tooltip" hidden></div>
<script nonce="${nonce}" src="${escape(chart)}"></script>
<script nonce="${nonce}" src="${escape(formatter)}"></script>
<script nonce="${nonce}">
const vscode=acquireVsCodeApi();
const byId=id=>document.getElementById(id);
const tabs=Array.from(document.querySelectorAll('[role=tab]'));
const labels={critical:'Kritisch',warning:'Warnung',info:'Info',ok:'OK'};
const metricNames={duration:'Dauer gesamt (s)',cpu:'CPU gesamt (s)',reads:'Logical Reads',executions:'Ausführungen'};
const metricHelp={
 [metricNames.executions]:'Anzahl der erfassten Ausführungen, einschließlich Abbrüchen und Fehlern.',
 [metricNames.duration]:'Summe der verstrichenen Laufzeit aller erfassten Ausführungen, einschließlich Wartezeit. Gleichzeitige Ausführungen zählen einzeln.',
 [metricNames.cpu]:'Summe der verbrauchten CPU-Zeit aller erfassten Ausführungen. Bei Parallelismus zählt die CPU-Zeit aller beteiligten Worker.',
 [metricNames.reads]:'Anzahl logischer Zugriffe auf 8-KB-Datenseiten. Wiederholte Zugriffe zählen mit; dies ist keine Anzahl physischer Datenträgerzugriffe.',
 'Ø Dauer (ms)':'Verstrichene Laufzeit pro Ausführung im Durchschnitt: Gesamtdauer geteilt durch Ausführungen.',
 'Max. Dauer (ms)':'Längste gemessene Laufzeit einer einzelnen Ausführung im ausgewerteten Zeitraum oder Intervall.',
 'Ø CPU (ms)':'Verbrauchte CPU-Zeit pro Ausführung im Durchschnitt: CPU-Gesamtzeit geteilt durch Ausführungen.',
 'Pläne':'Anzahl unterschiedlicher Ausführungspläne, die für diese Query im Zeitraum verwendet wurden.',
 'Abbrüche / Fehler':'Anzahl der Ausführungen, die abgebrochen wurden oder mit einer Ausnahme endeten.',
 'Auffällig':'Die Query verursacht mindestens ${standoutPercent} % der gesamten im Zeitraum erfassten Query-Laufzeit.',
 'Ausf. vorher':'Anzahl der Ausführungen in der älteren Hälfte des Zeitraums.',
 'Ø ms vorher':'Durchschnittliche Laufzeit pro Ausführung in der älteren Hälfte des Zeitraums, in Millisekunden.',
 'Ausf. nachher':'Anzahl der Ausführungen in der jüngeren Hälfte des Zeitraums.',
 'Ø ms nachher':'Durchschnittliche Laufzeit pro Ausführung in der jüngeren Hälfte des Zeitraums, in Millisekunden.',
 'Faktor':'Ø-Dauer nachher geteilt durch Ø-Dauer vorher. 2× bedeutet: pro Ausführung im Schnitt doppelt so langsam.',
 'Mehrzeit (s)':'Differenz der Ø-Dauer × Ausführungen nachher: geschätzte zusätzliche Gesamtlaufzeit in der jüngeren Hälfte.',
 'Equality':'Vorgeschlagene Schlüsselspalten aus Gleichheitsfiltern, zum Beispiel KundenID = 42.',
 'Inequality':'Vorgeschlagene Schlüsselspalten aus Bereichs- oder Ungleichheitsfiltern, zum Beispiel Datum >= @Von.',
 'Include':'Mitgespeicherte Spalten, die nicht zum Indexschlüssel gehören. Sie können Tabellennachschläge vermeiden.',
 'Seeks + Scans':'Anzahl der erfassten Zugriffe, bei denen SQL Server den vorgeschlagenen Index für einen Seek oder Scan hätte nutzen können. Nicht vom gewählten Zeitraum abhängig.',
 'Impact (%)':'Geschätzte prozentuale Senkung der Abfragekosten durch diesen Index. Kein gemessener Laufzeitgewinn.',
 'Score':'Mittlere geschätzte Abfragekosten (avg_total_user_cost) × Impact (0–100) × (Seeks + Scans). Auf ganze Zahlen gerundet. Höher steht weiter oben; keine Zeitangabe. Schreib- und Speicheraufwand des Indexes sind nicht eingerechnet.',
 'Vorschläge Tabelle':'Anzahl der aktuell erfassten Indexvorschläge für dieselbe Tabelle, auch außerhalb der angezeigten Top 25.',
 'Schreibzugriffe':'Erfasste INSERT-, UPDATE- und DELETE-Vorgänge, die den Index pflegen mussten. Gezählt werden Vorgänge, nicht geänderte Zeilen.',
 'Größe (MB)':'Vom Index belegter Speicher, berechnet aus den verwendeten Datenseiten.',
 'Dauer (s)':'Bei Blocking: bisherige Dauer des aktuellen Waits. Bei einer offenen Transaktion: Zeit seit ihrem Beginn.',
 'Wait':'Art des aktuellen SQL-Server-Wartevorgangs einer blockierten Anfrage.',
 'Letzte Ausführung':'Letzte erfasste Ausführung dieses Plans in den ausgewerteten Query-Store-Intervallen.',
 'Erzwungen':'SQL Server soll diesen Plan bei zukünftigen Kompilierungen verwenden. Das garantiert nicht, dass die Erzwingung gelingt.',
 'Wartezeit (s)':'Aufsummierte Wartezeit der Kategorie. Parallele Worker können gleichzeitig warten; dies ist keine verstrichene Zeit.'
};
const requests={},stale={},charts={};
let active='overview',queryId,pendingJump;
const css=name=>getComputedStyle(document.body).getPropertyValue(name).trim();
const palette=()=>['--vscode-charts-blue','--vscode-charts-orange','--vscode-charts-green','--vscode-charts-purple','--vscode-charts-red','--vscode-charts-yellow']
 .map((name,i)=>css(name)||['#1e88e5','#e69500','#2e7d32','#8e24aa','#d32f2f','#c0a000'][i]);
const hasChart=typeof Chart!=='undefined';
if(hasChart){Chart.defaults.color=css('--vscode-editor-foreground');Chart.defaults.borderColor=css('--vscode-panel-border')||'rgba(128,128,128,.3)';
 Chart.defaults.font.family=css('--vscode-font-family');Chart.defaults.animation=false;Chart.defaults.maintainAspectRatio=false;}
const nf=(value,digits=0)=>{const n=Number(value);return Number.isFinite(n)?n.toLocaleString('de-DE',{minimumFractionDigits:digits,maximumFractionDigits:digits}):String(value??'');};
const time=value=>{const d=new Date(value);return isNaN(d)?value:d.toLocaleString('de-DE',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});};
function el(tag,props={},...children){const e=document.createElement(tag);Object.assign(e,props);e.append(...children.filter(c=>c!==undefined&&c!==null));return e;}
function badge(severity){return el('span',{className:'badge '+severity,textContent:labels[severity]});}
function button(text,onclick,secondary){return el('button',{className:'action'+(secondary?' secondary':''),textContent:text,onclick});}
function metricHint(label,name=label){
 return el('span',{className:'metric-help',title:metricHelp[name],textContent:label});
}
function metricHints(...names){
 return el('p',{className:'hint'},...names.flatMap((name,i)=>[i?' · ':'Kennzahlen: ',metricHint(name)]));
}
function table(columns,rows,options={}){
 const t=el('table',{className:options.query?'query-table':''}),head=t.createTHead().insertRow();
 for(const c of columns){const th=el('th',{scope:'col',textContent:c.label}),help=metricHelp[c.label];if(help)th.title=help;if(c.num)th.className='n';head.append(th);}
 const body=t.createTBody();
 for(const row of rows){
  const tr=body.insertRow();
  for(const c of columns){const td=tr.insertCell();if(c.num)td.className='n';if(c.sql)td.className='sql';
   const v=c.render?c.render(row):row[c.index];if(v instanceof Node)td.append(v);else td.textContent=v??'';}
  if(options.open){tr.className='link';tr.tabIndex=0;tr.onclick=e=>{if(!e.target.closest('summary'))options.open(row);};
   tr.onkeydown=e=>{if(e.key==='Enter'&&!e.target.closest('summary')){e.preventDefault();options.open(row);}};}
 }
 const wrapper=el('div',{className:'scroll'},t);
 if(options.query){wrapper.tabIndex=0;wrapper.setAttribute('role','region');wrapper.setAttribute('aria-label',options.query);}
 return wrapper;
}
function metricColumn(rows,label,index,{divisor=1,digits=0,max,warn=false,suffix=''}={}){
 const ceiling=max??Math.max(0,...rows.map(r=>Number(r[index])).filter(Number.isFinite));
 return {label,num:true,render:r=>{
  const raw=Number(r[index]),value=nf(raw/divisor,digits)+suffix;
  if(!Number.isFinite(raw)||!ceiling)return value;
  const bar=el('progress',{max:ceiling,value:Math.max(0,Math.min(ceiling,raw))});
  bar.setAttribute('aria-hidden','true');
  return el('div',{className:warn?'metric metric-warn':'metric'},value,bar);
 }};
}
function chart(key,parent,config){
 charts[key]?.destroy();delete charts[key];
 if(!hasChart){parent.append(el('p',{className:'note',textContent:'Charts nicht verfügbar.'}));return;}
 const canvas=el('canvas'),box=el('div',{className:'chart'},canvas);parent.append(box);
 charts[key]=new Chart(canvas,config);
}
function bars(key,parent,title,rows,valueOf,labelOf,tooltip){
 const colors=palette();
 const plugins={legend:{display:false},title:{display:true,text:title}};
 if(tooltip)plugins.tooltip={callbacks:{label:({dataIndex})=>tooltip(rows[dataIndex])}};
 chart(key,parent,{type:'bar',data:{labels:rows.map(labelOf),datasets:[{label:title,data:rows.map(valueOf),backgroundColor:colors[0]}]},
  options:{indexAxis:'y',scales:{y:{ticks:{autoSkip:false}}},plugins,
   onClick:(_,items)=>{if(items.length&&rows[items[0].index].query)openDetail(rows[items[0].index].query);}}});
}
function range(){const preset=byId('preset').value;return{preset,from:byId('from').value,to:byId('to').value};}
function sectionOf(name){const s=byId(name);return{status:s.querySelector('.status'),body:s.querySelector('.body')};}
function load(section){
 const {status,body}=sectionOf(section);
 hideSqlTooltip();
 stale[section]=false;status.textContent='Lädt …';
 for(const key of Object.keys(charts))if(key.startsWith(section+':')){charts[key].destroy();delete charts[key];}
 body.replaceChildren();
 vscode.postMessage({action:'load',section,range:range(),metric:byId('metric').value,queryId,request:requests[section]=(requests[section]||0)+1});
}
function select(section){
 hideSqlTooltip();
 if(pendingJump&&pendingJump.section!==section)pendingJump=undefined;
 active=section;
 for(const t of tabs){const on=t.dataset.section===section;t.setAttribute('aria-selected',String(on));t.tabIndex=on?0:-1;byId(t.dataset.section).hidden=!on;}
 if(stale[section]!==false)load(section);
 finishJump(section);
}
function finishJump(section){
 if(pendingJump?.section!==section||active!==section)return;
 const target=byId(pendingJump.id);
 if(!target)return;
 pendingJump=undefined;target.focus();
}
function jumpTo(section,id){
 pendingJump={section,id};select(section);
}
function jumpToTop(metric){
 const picker=byId('metric');
 if(picker.value!==metric){picker.value=metric;stale.top=true;}
 jumpTo('top','top-heading');
}
function openDetail(id){queryId=String(id);byId('tab-detail').disabled=false;stale.detail=true;select('detail');}
tabs.forEach((t,i)=>{
 t.onclick=()=>select(t.dataset.section);
 t.onkeydown=e=>{const enabled=tabs.filter(x=>!x.disabled),k=enabled.indexOf(t);
  const next={ArrowRight:(k+1)%enabled.length,ArrowLeft:(k+enabled.length-1)%enabled.length,Home:0,End:enabled.length-1}[e.key];
  if(next===undefined)return;e.preventDefault();enabled[next].focus();select(enabled[next].dataset.section);};
});
function reloadAll(){for(const t of tabs)stale[t.dataset.section]=true;select(active);}
byId('preset').onchange=()=>{const custom=byId('preset').value==='custom';byId('customRange').hidden=!custom;
 if(custom){if(!byId('from').value){const local=d=>new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
  byId('to').value=local(new Date());byId('from').value=local(new Date(Date.now()-86400000));}return;}
 reloadAll();};
byId('refresh').onclick=reloadAll;
byId('metric').onchange=()=>load('top');
function showInterval(minutes){byId('interval').textContent=minutes?'Query-Store-Intervall: '+minutes+' min':'';}
function failed(container,result,empty){
 if(result.error){container.append(el('p',{className:'note',textContent:result.error}));return true;}
 if(!result.rows.length){container.append(el('p',{className:'note',textContent:empty}));return true;}
 return false;
}
const syntaxWords=new Set(${JSON.stringify(sqlKeywords)}.split(' '));
function sqlCode(tag,text){
 const node=el(tag), lex=new RegExp(${JSON.stringify(sqlLex.source)},'giu');
 let match,end=0;
 while((match=lex.exec(text))){
  const value=match[0],first=value[0];
  let kind;
  if(value==='/*'){
   const markers=/\\/\\*|\\*\\//g;markers.lastIndex=lex.lastIndex;
   let depth=1,marker;
   while(depth&&(marker=markers.exec(text)))depth+=marker[0]==='/*'?1:-1;
   lex.lastIndex=depth?text.length:markers.lastIndex;kind='comment';
  }else if(value.startsWith('--'))kind='comment';
  else if(first==="'"||value[1]==="'")kind='string';
  else if(first==='['||first==='"'||first==='@')kind='identifier';
  else if(first>='0'&&first<='9')kind='number';
  else if(syntaxWords.has(value.toUpperCase()))kind='keyword';
  else continue;
  node.append(text.slice(end,match.index),el('span',{className:'syntax-'+kind,textContent:text.slice(match.index,lex.lastIndex)}));
  end=lex.lastIndex;
 }
 node.append(text.slice(end));
 return node;
}

const sqlTooltip=byId('sql-tooltip');
let tooltipAnchor, tooltipTimer;
function hideSqlTooltip(){
 clearTimeout(tooltipTimer);
 tooltipAnchor?.removeAttribute('aria-describedby');tooltipAnchor=undefined;sqlTooltip.hidden=true;
}
const deferTooltipClose=()=>{clearTimeout(tooltipTimer);tooltipTimer=setTimeout(hideSqlTooltip,180);};
sqlTooltip.onpointerenter=()=>clearTimeout(tooltipTimer);
sqlTooltip.onpointerleave=deferTooltipClose;
window.addEventListener('scroll',e=>{if(!sqlTooltip.contains(e.target))hideSqlTooltip();},true);
window.addEventListener('resize',hideSqlTooltip);
window.addEventListener('keydown',e=>{if(e.key==='Escape')hideSqlTooltip();});
function showSqlTooltip(anchor,text,truncated){
 clearTimeout(tooltipTimer);
 if(tooltipAnchor===anchor)return;
 hideSqlTooltip();tooltipAnchor=anchor;anchor.setAttribute('aria-describedby',sqlTooltip.id);
 let formatted=text,note=truncated?'Gekürzte Vorschau · vollständiger Text im Query-Detail.':'';
 if(typeof sqlFormatter==='undefined')note+=' Formatierung nicht verfügbar.';
 else{
  try{formatted=sqlFormatter.format(text,{language:'transactsql',keywordCase:'upper'});}
  catch(error){note+=' T-SQL konnte nicht formatiert werden; Originaltext wird angezeigt.';}
 }
 sqlTooltip.replaceChildren(el('strong',{textContent:'SQL-Vorschau'}),
  ...(note?[el('p',{className:'note',textContent:note.trim()})]:[]),sqlCode('pre',formatted));
 sqlTooltip.hidden=false;
 const rect=anchor.getBoundingClientRect(),gap=8;
 const below=rect.bottom+gap,above=rect.top-sqlTooltip.offsetHeight-gap;
 sqlTooltip.style.top=Math.max(gap,below+sqlTooltip.offsetHeight<=window.innerHeight?below:above)+'px';
 sqlTooltip.style.left=Math.max(gap,Math.min(rect.left,window.innerWidth-sqlTooltip.offsetWidth-gap))+'px';
}
function sqlPreview(text,limit){
 const truncated=text.length>limit, preview=text.slice(0,limit);
 const snippet=preview.trim(),target=sqlCode('span',snippet.slice(0,160));
 target.className='sql-preview';target.tabIndex=0;
 if(snippet.length>160||truncated)target.append('…');
 target.onpointerenter=target.onfocus=()=>showSqlTooltip(target,preview,truncated);
 target.onpointerleave=target.onblur=deferTooltipClose;
 return target;
}
const objectKinds={table:'Tabelle',function:'Funktion',procedure:'Prozedur'};
function objectCell(row,objects){
 const box=el('div');
 if(row[1])box.append(el('strong',{className:'query-owner',textContent:row[1],title:row[1]}));
 const refs=[];
 for(const object of objects?.rows?.[row[0]]??[]){
  const label=objectKinds[object.kind];
  if(!label)continue;
  const dot=el('span',{className:'object-dot object-'+object.kind});dot.setAttribute('aria-hidden','true');
  const description=label+' '+object.name;
  const ref=el('span',{className:'object-ref',title:description},dot,object.name);ref.setAttribute('aria-label',description);
  refs.push(ref);
 }
 box.append(...refs.slice(0,2));
 if(refs.length>2)box.append(el('details',{className:'object-more'},
  el('summary',{textContent:'+'+(refs.length-2)+' weitere'}),...refs.slice(2)));
 return box;
}
function objectLegend(body,result){
 body.append(el('p',{className:'hint'},...Object.entries(objectKinds).map(([kind,label])=>{
  const dot=el('span',{className:'object-dot object-'+kind});dot.setAttribute('aria-hidden','true');
  return el('span',{},dot,label+'   ');
 })));
 if(result.objects?.error)body.append(el('p',{className:'note',textContent:'Query-Objekte: '+result.objects.error}));
}
const queryColumns=result=>[{label:'Query-ID',index:0,num:true},{label:'Objekt',render:r=>objectCell(r,result.objects)},
 {label:'Text',sql:true,render:r=>sqlPreview(r[2],result.previewLength)}];

function kpiValue(value){
 if(value==null)return el('strong',{textContent:'—'});
 const mark=el('span',{className:'kpi-mark '+(value===0?'kpi-clear':'kpi-attention'),textContent:value===0?'✓':'!'});
 mark.setAttribute('aria-hidden','true');
 return el('strong',{},mark,nf(value));
}

const waitAdvice=new Map([
 ['Parallelism',['Bei teuren Queries den Ausführungsplan und die Logical Reads prüfen. MAXDOP nicht allein wegen dieser Wartezeit ändern.','cpu']],
 ['CPU',['SQL-Server- und Host-CPU zur gleichen Zeit prüfen. In Top Queries nach CPU sortieren. CPU-Wartezeit ist keine verbrauchte CPU-Zeit.','cpu']],
 ['Lock',['Unter Probleme prüfen, ob aktuell Blocking oder eine lange Transaktion sichtbar ist. Historische Sperren sind dort nicht unbedingt noch zu sehen.','blocking']],
 ['Buffer IO',['Queries mit vielen Logical Reads und die Latenz der Datendateien prüfen.','reads']],
 ['Other Disk IO',['Datenträgerlatenz und zeitgleiche Wartungsjobs prüfen.','duration']],
 ['Tran Log IO',['Große Schreibtransaktionen und die Latenz der Logdatei prüfen.','duration']],
 ['Memory',['Speicheranforderungen und mögliche Spills im Ausführungsplan prüfen.','duration']],
 ['Network IO',['Bei großen Ergebnissen prüfen, ob der Client die Daten zügig abholt und nur benötigte Zeilen und Spalten anfordert.','duration']]
]);
function renderWaitGuide(body,rows){
 const list=el('ul'),targets=new Set();
 for(const [category] of rows.slice(0,2)){
  const [tip,target]=waitAdvice.get(category)??['Zeitraum eingrenzen und teure Queries mit ihren Ausführungsplänen vergleichen.','duration'];
  list.append(el('li',{},el('strong',{textContent:category+': '}),tip));targets.add(target);
 }
 body.append(el('p',{className:'hint',textContent:'Summierte Wartezeit der erfassten Queries im gewählten Zeitraum. Parallele Worker können gleichzeitig warten; die Summe ist keine verstrichene Zeit.'}),
  el('h3',{textContent:'Was prüfen?'}),list,
  el('div',{className:'actions guide-actions'},...Array.from(targets,target=>target==='blocking'
   ?button('Blocking prüfen',()=>jumpTo('problems','blocking-heading'),true)
   :button('Top Queries: '+metricNames[target],()=>jumpToTop(target),true))));
}
function renderTimelineGuide(body){
 body.append(el('p',{className:'hint'},'Blau (rechte Achse): ',metricHint(metricNames.executions),
   '. Orange und Grün (linke Achse): ',metricHint(metricNames.duration),' und ',metricHint(metricNames.cpu),
   '. Im Tooltip zusätzlich: ',metricHint('Ø Dauer (ms)'),' und ',metricHint('Ø CPU (ms)'),'.'),
  el('h3',{textContent:'Was prüfen?'}),
  el('ul',{},
   el('li',{},'Mehr Ausführungen bei ähnlicher Ø-Dauer: Zeitraum um die Spitze eingrenzen, nach Ausführungen sortieren und zeitgleiche Jobs, Importe oder Anwendungsänderungen prüfen.'),
   el('li',{},'Höhere Ø-Dauer bei ähnlich vielen Ausführungen: Den Query-Mix prüfen und einen Zeitraum vor und nach dem Anstieg wählen, um Regressionen und Ausführungspläne zu vergleichen.')),
  el('div',{className:'actions guide-actions'},
   button('Top Queries: Ausführungen',()=>jumpToTop('executions'),true),
   button('Regressionen prüfen',()=>jumpTo('problems','regressions-heading'),true)));
}

function renderOverview(body,d){
 const light=byId('light');light.className='badge light '+d.severity;light.textContent=labels[d.severity];
 if(d.queryStore)showInterval(d.queryStore.interval);
 const cards=el('div',{className:'kpis'});
 for(const [value,label,title,section,id] of [
  [d.counts.regressions,'Regressionen zu prüfen','Mindestens 10 Ausführungen insgesamt und 3 je Zeitraumhälfte; die Ø-Dauer hat sich mindestens verdoppelt.','problems','regressions-heading'],
  [d.counts.indexes,'Indexvorschläge mit hohem Impact','Geschätzter Impact über ${highImpact.impact} % bei mindestens ${highImpact.accesses} Seeks oder Scans. Der Vorschlag ist keine Garantie für einen Gewinn.','problems','missing-index-heading'],
  [d.counts.queries,'Auffällige Top Queries','Je Query mindestens ${standoutPercent} % der gesamten im Zeitraum erfassten Query-Laufzeit.','top','top-heading']
 ]){
  cards.append(el('button',{className:'action secondary kpi',title:title+(value==null?' Kennzahl nicht verfügbar.':''),
   onclick:()=>section==='top'?jumpToTop('duration'):jumpTo(section,id)},kpiValue(value),label));
 }
 body.append(cards);
 const problems=d.findings.filter(f=>f.severity!=='ok'),passed=d.findings.filter(f=>f.severity==='ok');
 body.append(el('h2',{textContent:'Findings'}));
 const columns=[{label:'Priorität',render:f=>badge(f.severity)},{label:'Bereich',render:f=>f.area},{label:'Befund',render:f=>f.finding},{label:'Nächster Schritt',render:f=>f.action}];
 body.append(problems.length?table(columns,problems):el('p',{textContent:'Keine Auffälligkeiten.'}));
 if(passed.length){const details=el('details',{},el('summary',{textContent:passed.length+' Prüfungen ohne Befund'}),table(columns.filter((_,i)=>i!==3),passed));body.append(details);}
 if(d.queryStore?.message){body.append(el('p',{className:'note',textContent:d.queryStore.message}));return;}
 if(d.topQueries){
  body.append(el('h2',{textContent:'Top Queries'}));
  if(d.topQueries.error)body.append(el('p',{className:'note',textContent:d.topQueries.error}));
  else renderTop(body,{...d.topQueries.rows,interval:d.queryStore.interval},'overview','duration');
 }
 const grid=el('div',{className:'grid'});body.append(grid);
 const waits=el('div',{},el('h2',{},metricHint('Wait-Kategorien (s)','Wartezeit (s)')));grid.append(waits);
 if(d.waits.length){
  bars('overview:waits',waits,'Wartezeit (s)',d.waits.map(r=>({label:r[0],value:Number(r[1])/1000})),r=>r.value,r=>r.label);
  renderWaitGuide(waits,d.waits);
 }else waits.append(el('p',{className:'note',textContent:'Keine Wartezeiten im Zeitraum.'}));
 const timeline=el('div',{},el('h2',{textContent:'Verlauf je Intervall'}));grid.append(timeline);
 if(!d.timeline.length){timeline.append(el('p',{className:'note',textContent:'Keine Ausführungen im Zeitraum.'}));return;}
 const colors=palette();
 chart('overview:timeline',timeline,{type:'line',data:{labels:d.timeline.map(r=>time(r[0])),datasets:[
  {label:'Ausführungen',data:d.timeline.map(r=>Number(r[1])),borderColor:colors[0],backgroundColor:colors[0],yAxisID:'y1'},
  {label:'Dauer (s)',data:d.timeline.map(r=>Number(r[2])/1000),borderColor:colors[1],backgroundColor:colors[1],yAxisID:'y'},
  {label:'CPU (s)',data:d.timeline.map(r=>Number(r[3])/1000),borderColor:colors[2],backgroundColor:colors[2],yAxisID:'y'}]},
  options:{interaction:{mode:'index',intersect:false},
   scales:{y:{position:'left',title:{display:true,text:'s'}},y1:{position:'right',grid:{drawOnChartArea:false},title:{display:true,text:'Ausführungen'}}},
   plugins:{tooltip:{callbacks:{footer:items=>{
    const row=d.timeline[items[0]?.dataIndex],count=Number(row?.[1]);
    return count>0?['Ø Dauer (ms): '+nf(Number(row[2])/count,2),'Ø CPU (ms): '+nf(Number(row[3])/count,2)]:[];
   }}}}}});
 renderTimelineGuide(timeline);
}

function queryMetricLines({executions,duration,avg,max,cpu,reads,failures}){
 return [
  metricNames.executions+': '+nf(executions),
  metricNames.duration+': '+nf(duration/1000,4),
  'Ø Dauer (ms): '+nf(avg,2),
  'Max. Dauer (ms): '+nf(max,1),
  metricNames.cpu+': '+nf(cpu/1000,4),
  metricNames.reads+': '+nf(reads),
  'Abbrüche / Fehler: '+nf(failures)
 ];
}
function topTooltip({row}){
 const [,,,executions,duration,avg,max,cpu,reads,plans,failures,standout]=row;
 return [...queryMetricLines({executions,duration,avg,max,cpu,reads,failures}),
  'Pläne: '+nf(plans),'Auffällig: '+(standout==='1'?'Ja (≥ ${standoutPercent} % der Gesamtdauer)':'Nein')];
}
function renderTop(body,d,section='top',metric=byId('metric').value){
 showInterval(d.interval);
 if(section==='top')body.append(el('h2',{id:'top-heading',tabIndex:-1},'Top 50 nach ',metricHint(metricNames[metric])));
 if(!d.rows.length){body.append(el('p',{className:'note',textContent:'Keine Ausführungen im Zeitraum.'}));return;}
 const column={duration:4,cpu:7,reads:8,executions:3}[metric],seconds=metric==='duration'||metric==='cpu';
 const rows=d.rows.map(r=>({query:r[0],label:'#'+r[0]+(r[1]?' '+r[1]:''),row:r}));
 const byExec=[...rows].sort((a,b)=>Number(b.row[3])-Number(a.row[3])).slice(0,10);
 const grid=el('div',{className:'grid'});body.append(grid);
 const left=el('div'),right=el('div');grid.append(left,right);
 bars(section+':metric',left,'Top 10 · '+metricNames[metric],rows.slice(0,10),r=>Number(r.row[column])/(seconds?1000:1),r=>r.label,topTooltip);
 bars(section+':exec',right,'Top 10 · Ausführungen',byExec,r=>Number(r.row[3]),r=>r.label,topTooltip);
 body.append(el('p',{className:'hint',textContent:(section==='overview'?'Balken':'Balken oder Zeile')+' anklicken für Text, Pläne und Indexvorschläge.'}));
 if(section==='overview'){
  body.append(metricHints(...Object.values(metricNames),'Ø Dauer (ms)','Max. Dauer (ms)','Pläne','Abbrüche / Fehler','Auffällig'));
  return;
 }
 body.append(el('p',{className:'hint',textContent:'Balken zeigen den Anteil am größten Tabellenwert derselben Spalte.'}));
 objectLegend(body,d);
 body.append(table([...queryColumns(d),
  metricColumn(d.rows,'Ausführungen',3),metricColumn(d.rows,'Dauer gesamt (s)',4,{divisor:1000,digits:1}),
  {label:'Ø Dauer (ms)',num:true,render:r=>nf(r[5],1)},{label:'Max. Dauer (ms)',num:true,render:r=>nf(r[6],1)},
  metricColumn(d.rows,'CPU gesamt (s)',7,{divisor:1000,digits:1}),metricColumn(d.rows,'Logical Reads',8),
  {label:'Pläne',num:true,index:9},{label:'Abbrüche / Fehler',num:true,render:r=>Number(r[10])>0
   ?el('span',{className:'metric-flag',textContent:nf(r[10])}):nf(r[10])},
  {label:'Auffällig',render:r=>r[11]==='1'?el('span',{className:'metric-flag',textContent:'≥ ${standoutPercent} %'}):''}],
  d.rows,{query:'Top Queries',open:r=>openDetail(r[0])}));
}

function renderProblems(body,d){
 if(d.interval)showInterval(d.interval);
 const copy=button('Problem-Kontext kopieren',()=>vscode.postMessage({action:'copyProblemContext',request:requests.problems}),true);
 copy.title='Kopiert den geladenen Bericht als Markdown, einschließlich SQL-Ausschnitten und Sitzungsdaten. Vor dem Teilen prüfen.';
 body.append(copy);
 body.append(el('h2',{id:'regressions-heading',tabIndex:-1,textContent:'Regressionen'}),el('p',{className:'hint',textContent:'Ø-Dauer der jüngeren Hälfte des Zeitraums mindestens doppelt so hoch wie in der älteren.'}));
 if(!failed(body,d.regressions,'Keine Regression im Zeitraum.')){
  objectLegend(body,d.regressions);
  body.append(table([...queryColumns(d.regressions),
   {label:'Ausf. vorher',num:true,render:r=>nf(r[3])},{label:'Ø ms vorher',num:true,render:r=>nf(r[4],1)},
   {label:'Ausf. nachher',num:true,render:r=>nf(r[5])},{label:'Ø ms nachher',num:true,render:r=>nf(r[6],1)},
   metricColumn(d.regressions.rows,'Faktor',7,{digits:1,suffix:'×',warn:true}),
   metricColumn(d.regressions.rows,'Mehrzeit (s)',8,{digits:1,divisor:1000,warn:true}),{label:'Pläne',num:true,index:9}],
   d.regressions.rows,{query:'Regressionen',open:r=>openDetail(r[0])}));
 }
 body.append(el('h2',{id:'missing-index-heading',tabIndex:-1,textContent:'Fehlende Indizes'}),el('p',{className:'hint',textContent:'Schätzungen des Optimizers seit dem Serverstart. Vor dem Anlegen mit bestehenden Indizes abgleichen.'}));
 if(!failed(body,d.missing,'Keine Vorschläge.'))body.append(table([{label:'Tabelle',index:0},{label:'Equality',index:1,sql:true},
  {label:'Inequality',index:2,sql:true},{label:'Include',index:3,sql:true},{label:'Seeks + Scans',num:true,render:r=>nf(r[4])},
  metricColumn(d.missing.rows,'Impact (%)',5,{max:100,digits:1}),{label:'Score',num:true,render:r=>nf(r[6])},{label:'Vorschläge Tabelle',num:true,index:7},
  {label:'Aktionen',render:r=>button('Skript',()=>vscode.postMessage({action:'openScript',script:r[8]}),true)}],d.missing.rows));
 body.append(el('h2',{textContent:'Ungenutzte Indizes'}),el('p',{className:'hint',textContent:'Ohne Seek, Scan und Lookup seit dem Serverstart'+(d.serverStart?' ('+d.serverStart+')':'')+'. Vor dem Löschen Monats- und Jahresläufe bedenken.'}));
 if(!failed(body,d.unused,'Keine ungenutzten Indizes.'))body.append(table([{label:'Tabelle',index:0},{label:'Index',index:1},
  {label:'Schreibzugriffe',num:true,render:r=>nf(r[2])},{label:'Größe (MB)',num:true,render:r=>nf(r[3],1)}],d.unused.rows));
 body.append(el('h2',{id:'blocking-heading',tabIndex:-1,textContent:'Blocking & lange Transaktionen'}));
 if(!failed(body,d.blocking,'Kein Blocking und keine Transaktion länger als 5 min.'))body.append(table([{label:'Art',index:0},
  {label:'Sitzung',num:true,index:1},{label:'Blockiert von',num:true,render:r=>r[2]==='0'?'':r[2]},{label:'Dauer (s)',num:true,render:r=>nf(r[3])},
  {label:'Wait',index:4},{label:'Login',index:5},{label:'Host',index:6},{label:'Programm',index:7},{label:'SQL',sql:true,render:r=>sqlCode('code',r[8])}],d.blocking.rows));
}

function renderDetail(body,d){
 showInterval(d.interval);
 const request=requests.detail;
 const copy=el('button',{className:'action copy-context',title:'Kontext für AI-Agent kopieren',
  onclick:()=>vscode.postMessage({action:'copyQueryContext',request})});
 copy.setAttribute('aria-label',copy.title);
 body.append(el('div',{className:'query-heading'},el('h2',{textContent:'Query '+d.query+(d.object?' · '+d.object:'')}),copy));
 body.append(sqlCode('pre',d.text),button('Im SQL-Editor öffnen',()=>vscode.postMessage({action:'openText',queryId:d.query})));
 body.append(el('h2',{},metricHint('Ø Dauer je Plan (ms)','Ø Dauer (ms)')));
 const planColors=new Map();
 if(!d.history.length)body.append(el('p',{className:'note',textContent:'Keine Ausführungen im Zeitraum.'}));
 else{
  const times=[...new Set(d.history.map(r=>r[1]))].sort(),plans=[...new Set(d.history.map(r=>r[0]))],colors=palette();
  chart('detail:history',body,{type:'line',data:{labels:times.map(time),datasets:plans.map((p,i)=>{
   const color=colors[i%colors.length];
   planColors.set(p,color);
   const values=new Map(d.history.filter(r=>r[0]===p).map(r=>[r[1],r]));
   return{label:'Plan '+p,data:times.map(t=>values.has(t)?Number(values.get(t)[3]):null),
    borderColor:color,backgroundColor:color,spanGaps:true,
    tooltip:{callbacks:{label:({dataIndex})=>{
     const [,,executions,avg,duration,max,cpu,reads,failures,avgCpu]=values.get(times[dataIndex]);
     return ['Plan '+p,...queryMetricLines({executions,duration,avg,max,cpu,reads,failures}),'Ø CPU (ms): '+nf(avgCpu,2)];
    }}}};})},
   options:{interaction:{mode:'index',intersect:false},
    plugins:{tooltip:{mode:'nearest',axis:'xy',intersect:false,filter:(_,i)=>i===0}}}});
  body.append(metricHints(metricNames.duration,'Max. Dauer (ms)',metricNames.cpu,metricNames.reads,'Abbrüche / Fehler'));
 }
 body.append(el('h2',{textContent:'Pläne im Zeitraum'}));
 if(!d.plans.length)body.append(el('p',{className:'note',textContent:'Keine Pläne mit Ausführungen im Zeitraum.'}));
 else body.append(table([{label:'Plan-ID',num:true,render:([id])=>{
  const color=planColors.get(id);
  if(!color)return id;
  const dot=el('span',{className:'object-dot'});dot.style.backgroundColor=color;dot.setAttribute('aria-hidden','true');
  return el('span',{},dot,id);
 }},{label:'Erzwungen',index:1},{label:'Ausführungen',num:true,render:r=>nf(r[2])},
  {label:'Ø Dauer (ms)',num:true,render:r=>nf(r[3],1)},{label:'Ø CPU (ms)',num:true,render:r=>nf(r[4],1)},{label:'Letzte Ausführung',render:r=>r[5]?time(r[5]):''},
  {label:'Aktionen',render:r=>el('div',{className:'actions'},
   button('Plan anzeigen',()=>vscode.postMessage({action:'openPlan',queryId:d.query,planId:r[0]}),true),
   button(r[1]==='ja'?'Unforce Plan':'Force Plan',()=>vscode.postMessage({
    action:'setPlanForced',queryId:d.query,planId:r[0],force:r[1]!=='ja',request:requests.detail
   })))}],d.plans));
 body.append(el('h2',{textContent:'Indexvorschläge aus dem Plan'}));
 if(failed(body,{error:d.indexes.error,rows:d.indexes.rows??[]},'Die Pläne enthalten keine Indexvorschläge.'))return;
 for(const index of d.indexes.rows)body.append(el('p',{},badge(index.impact>=80?'warning':'info'),' ',metricHint('Impact '+nf(index.impact,1)+' %','Impact (%)'),' · '+index.table+(index.database?' · '+index.database:'')),
  sqlCode('pre',index.sql),button('Im SQL-Editor öffnen',()=>vscode.postMessage({action:'openScript',script:index.script})));
}

const renderers={overview:renderOverview,top:renderTop,problems:renderProblems,detail:renderDetail};
window.addEventListener('message',event=>{
 const m=event.data;
 if(m?.action==='planChanged'){reloadAll();return;}
 if(!m||!renderers[m.section]||m.request!==requests[m.section])return;
 const {status,body}=sectionOf(m.section);
 body.replaceChildren();status.textContent=m.error||'';
 if(m.error){if(pendingJump?.section===m.section)pendingJump=undefined;
  if(m.section==='overview'){const light=byId('light');light.className='badge light '+(m.unreachable?'critical':'info');
   light.textContent=m.unreachable?labels.critical:'Status unbekannt';}return;}
 renderers[m.section](body,m.data);
 finishJump(m.section);
});
select('overview');
</script></body></html>`;
}
import { highImpact } from "./health";
import { standoutPercent } from "./queryStore";
