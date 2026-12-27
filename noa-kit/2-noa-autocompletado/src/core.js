// Lógica pura (sin VS Code): índice de Lib:: y análisis del archivo abierto.
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const KEYWORDS = ["and", "as", "assert", "borrow", "bmut", "break", "continue", "elif", "else", "enum", "extern", "false", "fn", "for", "if", "import", "in", "match", "mut", "not", "or", "own", "panic", "pub", "req", "return", "struct", "true", "var", "while"];
const TYPES = ["bool", "float", "i32", "i64", "int", "string", "u32", "u64"];

/** Sustituye comentarios y contenido de cadenas por espacios, sin mover posiciones. */
function mask(source) {
  return source.replace(/\/\/[^\n]*|\/\*[\s\S]*?(\*\/|$)|"(\\.|[^"\\\n])*"?/g, (m) =>
    m[0] === '"'
      ? m.replace(/(?!^")(?!"$)[^\n]/g, " ")
      : m.replace(/[^\n]/g, " "));
}

function parseParams(raw) {
  return raw.split(",").map((p) => p.trim()).filter((p) => p && p !== "...").map((p) => {
    const m = p.match(/^(?:(own|borrow|bmut)\s+)?(\w+)\s*:\s*(\w+)/);
    return m ? { mode: m[1] || "", name: m[2], type: m[3] } : { mode: "", name: p, type: "" };
  });
}

function parseFunctions(source) {
  const clean = mask(source);
  const re = /\b(pub\s+)?(extern\s+"[^"]*"\s+)?fn\s+(\w+)\s*\(([^)]*)\)\s*(?:->\s*(\w+))?/g;
  return [...clean.matchAll(re)].map((m) => ({
    name: m[3], params: parseParams(m[4]), ret: m[5] || "",
    isPublic: !!m[1], isExtern: !!m[2], offset: m.index + m[0].indexOf(m[3], m[0].indexOf("fn") + 2),
  }));
}

function parseImports(source) {
  const clean = mask(source);
  return [...clean.matchAll(/^[ \t]*import\s+(\w+(?:::\w+)*)\s*;/gm)].map((m) => ({
    path: m[1].split("::"), offset: m.index, end: m.index + m[0].length,
  }));
}

function signature(fn, name = fn.name) {
  const params = fn.params.map((p) => `${p.mode ? p.mode + " " : ""}${p.name}: ${p.type}`).join(", ");
  return `${name}(${params})${fn.ret ? " -> " + fn.ret : ""}`;
}

/**
 * Recorre lib/ y devuelve { "math": {functions, namespace}, "math::sqrt": {...}, "print": {...} }.
 * La clave es lo que va detrás de `import Lib::`.
 */
function buildIndex(libRoot) {
  const files = new Map();
  (function walk(dir, rel) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isDirectory()) walk(path.join(dir, entry.name), [...rel, entry.name]);
      else if (entry.name.endsWith(".noa")) {
        const file = path.join(dir, entry.name);
        const source = fs.readFileSync(file, "utf8");
        const functions = parseFunctions(source)
          .filter((f) => f.isPublic && !f.isExtern)
          .map((f) => ({ name: f.name, params: f.params, ret: f.ret, file, offset: f.offset }));
        files.set([...rel, entry.name.slice(0, -4)].join("::"), { functions, imports: parseImports(source) });
      }
    }
  })(libRoot, []);

  const index = {};
  const resolve = (key, seen) => {
    if (seen.has(key)) return [];
    seen.add(key);
    const unit = files.get(key) || files.get(`${key}::mod`);
    if (!unit) return [];
    if (files.has(key)) {
      // Familia: Str.noa + Str_i64.noa + ... declaran el mismo nombre.
      const own = unit.functions[0];
      const parent = key.split("::").slice(0, -1);
      const leaf = key.split("::").pop();
      return [...files.entries()]
        .filter(([k]) => k.split("::").length === parent.length + 1 && k.startsWith([...parent, ""].join("::")) && k.split("::").pop().startsWith(`${leaf}_`))
        .flatMap(([, u]) => u.functions.filter((f) => own && f.name === own.name))
        .concat(unit.functions);
    }
    return unit.functions.concat(unit.imports.filter((i) => i.path[0] === "Lib").flatMap((i) => resolve(i.path.slice(1).join("::"), seen)));
  };

  for (const key of files.keys()) {
    const isPackage = key.endsWith("::mod");
    const name = isPackage ? key.slice(0, -5) : key;
    const leaf = name.split("::").pop();
    if (leaf.startsWith("_") || /^[A-Za-z]+_(i32|i64|u32|u64|float|bool|string)$/.test(leaf)) continue;
    const unit = files.get(key);
    // Paquetes con funciones propias (list.push) muestran esas; si solo re-exportan (math), las re-exportadas.
    const functions = isPackage && unit.functions.length ? unit.functions : resolve(name, new Set());
    if (functions.length) index[name] = { functions, namespace: isPackage ? leaf : null };
  }
  return index;
}

/** Símbolos declarados en el archivo abierto. */
function parseDocument(source) {
  const clean = mask(source);
  const functions = parseFunctions(source);
  const variables = [...clean.matchAll(/\bvar\s+(mut\s+)?(\w+)(?:\s*:\s*(\w+))?(?:\s*=\s*(\w+)\s*\{)?/g)].map((m) => ({
    name: m[2], mutable: !!m[1], type: m[3] || m[4] || "", offset: m.index + m[0].indexOf(m[2], 3 + (m[1] || "").length),
  }));
  const blocks = (kind) => [...clean.matchAll(new RegExp(`\\b${kind}\\s+(\\w+)\\s*\\{([^}]*)\\}`, "g"))].map((m) => ({
    name: m[1],
    offset: m.index + m[0].indexOf(m[1], kind.length),
    members: kind === "struct"
      ? [...m[2].matchAll(/(\w+)\s*:\s*(\w+)/g)].map((x) => ({ name: x[1], type: x[2] }))
      : [...m[2].matchAll(/(\w+)(\s*\([^)]*\))?/g)].map((x) => ({ name: x[1], type: (x[2] || "").trim() })),
  }));
  return { clean, functions, variables, structs: blocks("struct"), enums: blocks("enum"), imports: parseImports(source) };
}

/** Funciones utilizables según los imports: [{label, fn, module}]. */
function importedFunctions(doc, index) {
  const out = [];
  for (const { path: p } of doc.imports) {
    if (p[0] !== "Lib") continue;
    const module = p.slice(1).join("::");
    const entry = index[module];
    if (!entry) continue;
    for (const fn of entry.functions) {
      if (entry.namespace) out.push({ label: `${entry.namespace}.${fn.name}`, fn, module });
      else out.push({ label: fn.name, fn, module });
    }
  }
  return out;
}

/** Texto e índice donde insertar `import Lib::x;`. */
function importEdit(source, module) {
  const doc = parseImports(source);
  if (doc.some((i) => i.path.join("::") === `Lib::${module}`)) return null;
  const line = `import Lib::${module};`;
  if (!doc.length) return { offset: 0, text: `${line}\n` };
  return { offset: doc[doc.length - 1].end, text: `\n${line}` };
}

/** Módulos que ofrecen `name` (o `ns.name`), del más específico al más general. */
function modulesFor(index, name, ns) {
  return Object.entries(index)
    .filter(([, e]) => (ns ? e.namespace === ns : !e.namespace) && e.functions.some((f) => f.name === name))
    .map(([module]) => module)
    .sort((a, b) => a.length - b.length);
}

/** Llamada abierta bajo el cursor: { name, argument }. */
function callAt(source, offset) {
  const text = mask(source.slice(0, offset));
  let depth = 0, commas = 0;
  for (let i = text.length - 1; i >= 0; i--) {
    const c = text[i];
    if (c === ")") depth++;
    else if (c === "(") {
      if (depth === 0) {
        const m = text.slice(0, i).match(/(\w+(?:\.\w+)?)\s*$/);
        return m ? { name: m[1], argument: commas } : null;
      }
      depth--;
    } else if (c === "," && depth === 0) commas++;
    else if (c === ";" || c === "{" || c === "}") return null;
  }
  return null;
}

module.exports = { KEYWORDS, TYPES, mask, parseFunctions, parseImports, parseDocument, signature, buildIndex, importedFunctions, importEdit, modulesFor, callAt };
