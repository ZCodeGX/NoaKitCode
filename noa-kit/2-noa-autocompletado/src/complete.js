// Decide qué sugerir en una posición. Sin dependencias de VS Code.
"use strict";
const core = require("./core");

const snippet = (fn) => fn.params.map((p, i) => `\${${i + 1}:${p.name}}`).join(", ");

function functionItem(name, fn, extra) {
  return { label: name, kind: "function", insert: `${name}(${snippet(fn)})$0`, detail: core.signature(fn, name), ...extra };
}

/** Une sobrecargas (Str(i64), Str(float)...) en una sola sugerencia. */
function unique(items) {
  const seen = new Map();
  for (const item of items) {
    const key = `${item.kind}:${item.label}`;
    if (!seen.has(key)) seen.set(key, item);
  }
  return [...seen.values()];
}

function complete(source, offset, index) {
  const doc = core.parseDocument(source);
  const line = source.slice(source.lastIndexOf("\n", offset - 1) + 1, offset);
  // Nada dentro de comentarios o cadenas.
  const masked = core.mask(source.slice(0, offset));
  if (/\/\/[^"]*$/.test(line) || (masked.match(/"/g) || []).length % 2) return [];

  let m = line.match(/^\s*import\s+([\w:]*)$/);
  if (m) {
    return Object.keys(index).sort().map((module) => ({
      label: `Lib::${module}`, kind: "module", insert: `Lib::${module};`, replaceLength: m[1].length,
      detail: index[module].namespace ? "paquete" : "función de la librería",
    }));
  }

  if ((m = line.match(/\b(\w+)::\w*$/))) {
    const found = doc.enums.find((e) => e.name === m[1]);
    return found ? found.members.map((v) => ({
      label: v.name, kind: "enum", insert: v.type ? `${v.name}($1)` : v.name, detail: `${found.name}::${v.name}${v.type}`,
    })) : [];
  }

  if ((m = line.match(/\b([A-Za-z_]\w*)\.\w*$/))) {
    const owner = m[1];
    const variable = [...doc.variables].reverse().find((v) => v.name === owner && v.offset < offset);
    const param = doc.functions.flatMap((f) => f.params).find((p) => p.name === owner);
    const struct = doc.structs.find((s) => s.name === (variable || param || {}).type);
    if (struct) return struct.members.map((f) => ({ label: f.name, kind: "field", insert: f.name, detail: `${f.name}: ${f.type}` }));
    const [module, entry] = Object.entries(index).find(([, e]) => e.namespace === owner) || [];
    if (!entry) return [];
    const edit = core.importEdit(source, module);
    return unique(entry.functions.map((fn) => ({ ...functionItem(fn.name, fn), edit })));
  }

  const items = [];
  for (const fn of doc.functions) items.push(functionItem(fn.name, fn, { sort: "0" }));
  for (const v of doc.variables) if (v.offset < offset) items.push({ label: v.name, kind: "variable", insert: v.name, detail: `${v.mutable ? "var mut" : "var"}${v.type ? ": " + v.type : ""}`, sort: "0" });
  for (const p of new Set(doc.functions.flatMap((f) => f.params.map((x) => x.name)))) items.push({ label: p, kind: "variable", insert: p, detail: "parámetro", sort: "1" });
  for (const s of doc.structs) items.push({ label: s.name, kind: "struct", insert: s.name, detail: "struct", sort: "1" });
  for (const e of doc.enums) items.push({ label: e.name, kind: "enum", insert: e.name, detail: "enum", sort: "1" });
  for (const { label, fn, module } of core.importedFunctions(doc, index)) items.push(functionItem(label, fn, { sort: "2", source: `Lib::${module}` }));

  // Como Pylance: ofrecer lo no importado y añadir el import al aceptar.
  const have = new Set(items.map((i) => i.label));
  for (const [module, entry] of Object.entries(index).sort((a, b) => a[0].length - b[0].length)) {
    for (const fn of entry.functions) {
      const label = entry.namespace ? `${entry.namespace}.${fn.name}` : fn.name;
      if (have.has(label)) continue;
      have.add(label);
      items.push(functionItem(label, fn, { sort: "5", edit: core.importEdit(source, module), source: `+ import Lib::${module}` }));
    }
  }
  for (const k of core.TYPES) items.push({ label: k, kind: "type", insert: k, detail: "tipo", sort: "3" });
  for (const k of core.KEYWORDS) items.push({ label: k, kind: "keyword", insert: k, detail: "palabra clave", sort: "4" });
  return unique(items);
}

/** Firmas (todas las sobrecargas) de `name` o `ns.name`. */
function lookup(source, name, index) {
  const doc = core.parseDocument(source);
  const local = doc.functions.filter((f) => f.name === name).map((fn) => ({ label: name, fn, module: null }));
  if (local.length) return local;
  const imported = core.importedFunctions(doc, index).filter((i) => i.label === name);
  const [a, b] = name.split(".");
  const found = imported.length ? imported : core.modulesFor(index, b || a, b ? a : null).slice(0, 1)
    .flatMap((module) => index[module].functions.filter((f) => f.name === (b || a)).map((fn) => ({ label: name, fn, module })));
  const seen = new Set();
  return found.filter((i) => !seen.has(core.signature(i.fn)) && seen.add(core.signature(i.fn)));
}

/** Imports que faltan por las llamadas del archivo, y líneas de import repetidas. */
function organizeImports(source, index) {
  const doc = core.parseDocument(source);
  const local = new Set(doc.functions.map((f) => f.name));
  const have = new Set(core.importedFunctions(doc, index).map((i) => i.label));
  const missing = new Set();
  for (const m of doc.clean.matchAll(/(?<![\w.:])(?:(\w+)\.)?(\w+)\s*\(/g)) {
    const [, ns, name] = m;
    const label = ns ? `${ns}.${name}` : name;
    if (have.has(label) || (!ns && local.has(name))) continue;
    const module = core.modulesFor(index, name, ns)[0];
    if (module) missing.add(module);
  }
  const lines = source.split("\n");
  const seen = new Set();
  const out = lines.filter((l) => {
    const m = l.match(/^\s*import\s+([\w:]+)\s*;\s*$/);
    return !m || (!seen.has(m[1]) && seen.add(m[1]));
  });
  let last = -1;
  out.forEach((l, i) => { if (/^\s*import\s/.test(l)) last = i; });
  out.splice(last + 1, 0, ...[...missing].sort().map((mod) => `import Lib::${mod};`));
  return out.join("\n");
}

module.exports = { complete, lookup, organizeImports };
