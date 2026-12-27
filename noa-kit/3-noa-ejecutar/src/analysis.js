// Análisis sin VS Code: avisos propios (amarillo/rojo) y lectura de errores de noac.
"use strict";

/** Comentarios y contenido de cadenas en blanco, sin mover posiciones. Conserva las {expr} de f"...". */
function mask(source) {
  return source.replace(/\/\/[^\n]*|\/\*[\s\S]*?(\*\/|$)|f?"(\\.|[^"\\\n])*"?/g, (m) => {
    if (m.startsWith('f"')) return m.replace(/\{[^}"]*\}|[^\n"]/g, (x, i) => (x.length > 1 ? x : i === 0 ? x : " "));
    if (m.startsWith('"')) return m.replace(/(?!^")(?!"$)[^\n]/g, " ");
    return m.replace(/[^\n]/g, " ");
  });
}

const issue = (start, length, message, severity) => ({ start, length, message, severity });

/** Bloque { ... } que empieza en la primera llave desde `from`; devuelve su final. */
function blockEnd(text, from) {
  let depth = 0;
  for (let i = text.indexOf("{", from); i >= 0 && i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return i + 1;
  }
  return text.length;
}

/** Errores de estructura (se ven al escribir, sin guardar). */
function structure(source) {
  const out = [];
  const text = mask(source);
  const stack = [];
  const close = { ")": "(", "]": "[", "}": "{" };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if ("([{".includes(c)) stack.push({ c, i });
    else if (close[c]) {
      if (stack.length && stack[stack.length - 1].c === close[c]) stack.pop();
      else out.push(issue(i, 1, `«${c}» sin apertura`, "error"));
    }
  }
  for (const { c, i } of stack) out.push(issue(i, 1, `«${c}» sin cerrar`, "error"));
  for (const m of source.matchAll(/\/\/[^\n]*|\/\*[\s\S]*?(\*\/|$)|"(\\.|[^"\\\n])*("?)/g)) {
    if (m[0].startsWith('"') && !m[3]) out.push(issue(m.index, m[0].length, "Cadena sin cerrar", "error"));
    if (m[0].startsWith("/*") && !m[1]) out.push(issue(m.index, 2, "Comentario sin cerrar", "error"));
  }
  return out;
}

/** Avisos leves: cosas que compilan pero conviene revisar. */
function warnings(source) {
  const out = [];
  const text = mask(source);
  const uses = (scope, name) => [...scope.matchAll(new RegExp(`(?<!\\w)(?<!(?<!\\.)\\.)${name}(?!\\w)`, "g"))].length;

  const fnRe = /\b(extern\s+"[^"]*"\s+)?fn\s+\w+\s*\(([^)]*)\)/g;
  for (const m of text.matchAll(fnRe)) {
    if (m[1]) continue;
    const end = blockEnd(text, m.index + m[0].length);
    const scope = text.slice(m.index, end);

    for (const v of scope.matchAll(/\bvar\s+(mut\s+)?(\w+)/g)) {
      const [whole, mut, name] = v;
      const at = m.index + v.index + whole.length - name.length;
      if (name.startsWith("_")) continue;
      if (uses(scope, name) === 1) out.push(issue(at, name.length, `La variable «${name}» no se usa`, "warning"));
      else if (mut) {
        const assigned = new RegExp(`(?<![\\w.])(?<!\\bvar\\s+mut\\s+)${name}\\s*=(?!=)`).test(scope);
        const lent = new RegExp(`[(,]\\s*${name}\\s*[,)]|(?<![\\w.])${name}\\.\\w+\\s*=(?!=)`).test(scope);
        if (!assigned && !lent) out.push(issue(at, name.length, `«${name}» es «mut» pero nunca se reasigna`, "warning"));
      }
    }

    for (const p of m[2].matchAll(/(?:\b(?:own|borrow|bmut)\s+)?\b(\w+)\s*:\s*\w+/g)) {
      const name = p[1];
      if (name.startsWith("_") || uses(scope.slice(m[0].length), name) > 0) continue;
      const at = m.index + m[0].indexOf("(") + 1 + p.index + p[0].indexOf(name);
      out.push(issue(at, name.length, `El parámetro «${name}» no se usa`, "warning"));
    }
  }

  const seen = new Set();
  // Sin main es un módulo (p. ej. mod.noa): sus imports pueden existir solo para reexportar.
  const isProgram = /\bfn\s+main\s*\(/.test(text);
  for (const m of text.matchAll(/^[ \t]*import\s+(Lib(?:::\w+)+)\s*;/gm)) {
    const at = m.index + m[0].indexOf("Lib");
    const leaf = m[1].split("::").pop();
    if (seen.has(m[1])) { out.push(issue(at, m[1].length, `Import repetido: ${m[1]}`, "warning")); continue; }
    seen.add(m[1]);
    // Un paquete (math, list, str...) puede usarse como ns.fn() o con nombres sueltos: solo se avisa
    // cuando el import es de una función concreta y nadie la llama.
    const packages = ["dict", "io", "json", "list", "math", "str", "sys", "time", "zgx", "trig"];
    if (!isProgram || packages.includes(leaf)) continue;
    if (!new RegExp(`(?<![\\w:])${leaf}\\s*\\(`).test(text)) out.push(issue(at, m[1].length, `Import sin usar: ${m[1]}`, "warning"));
  }
  return out;
}

const lint = (source) => [...structure(source), ...warnings(source)];

/** Extrae error[Kind] y avisos [warn] de la salida de noac. */
function parseCompilerOutput(output) {
  const clean = output.replace(/\x1b\[[0-9;]*m/g, "");
  const found = [];
  const error = clean.match(/^(?:.*?)error\[(\w+)\]: ([\s\S]*)$/m);
  if (error) {
    let message = error[2].trim();
    let file = null, line = null, column = null;
    let m = message.match(/^error en (.+?\.noa): ([\s\S]*)$/);
    if (m) [file, message] = [m[1], m[2]];
    m = message.match(/\s*\(línea (\d+), columna (\d+)\)\s*$/);
    if (m) [line, column, message] = [Number(m[1]), Number(m[2]), message.slice(0, m.index)];
    // clang antepone su propio texto; se conserva solo lo importante.
    found.push({ kind: error[1], message, file, line, column, severity: "error" });
  }
  for (const m of clean.matchAll(/^\[(?:warn|force)\] (.*)$/gm)) found.push({ kind: "Aviso", message: m[1], file: null, line: null, column: null, severity: "warning" });
  return found;
}

/** Posición aproximada de un error del compilador dentro de `source`. */
function locate(source, diagnostic) {
  const lines = source.split("\n");
  const offsetOf = (line, column) => lines.slice(0, line).reduce((n, l) => n + l.length + 1, 0) + column;
  const wholeLine = (i) => {
    const column = lines[i].length - lines[i].trimStart().length;
    return { start: offsetOf(i, column), length: Math.max(1, lines[i].trimEnd().length - column), exact: true };
  };
  const { message, line, column } = diagnostic;

  if (line && line <= lines.length + 1) {
    let i = Math.min(line, lines.length) - 1;
    // Si falta un «;» o «}», el problema está al final de la línea anterior.
    if (/^Esperaba (Semicolon|RBrace|RParen)/.test(message) && !lines[i].slice(0, column - 1).trim()) {
      let j = i - 1;
      while (j > 0 && !mask(lines[j]).trim()) j--;
      if (j >= 0) i = j;
    }
    return wholeLine(i);
  }

  const text = mask(source);
  const find = (re) => {
    const m = re.exec(text);
    return m ? { start: m.index + m[0].indexOf(m[1]), length: m[1].length, exact: true } : null;
  };
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let m, found = null;
  if ((m = message.match(/Lib::([\w:]+)/))) found = find(new RegExp(`(Lib::${esc(m[1])})`));
  if (!found && (m = message.match(/asignar a variable inmutable '(\w+)'/))) found = find(new RegExp(`(?<!var\\s+)\\b(${m[1]})\\s*=(?!=)`));
  if (!found && (m = message.match(/Variable '(\w+)': tipo/))) found = find(new RegExp(`\\bvar\\s+(?:mut\\s+)?(${m[1]})\\b`));
  if (!found && (m = message.match(/Funci[oó]n '([\w.]+)'/))) found = find(new RegExp(`(?<!\\bfn\\s+)\\b(${esc(m[1])})\\s*\\(`));
  if (!found && (m = message.match(/en el módulo: ([\w.]+)/))) found = find(new RegExp(`\\b(${esc(m[1])})`));
  if (!found && (m = message.match(/['`«]([A-Za-z_][\w.]*)['`»]/))) found = find(new RegExp(`\\b(${esc(m[1])})\\b`));
  if (found) return found;
  const main = find(/\bfn\s+(main)\b/);
  return { ...(main || { start: 0, length: Math.max(1, lines[0].length) }), exact: false };
}

module.exports = { mask, lint, parseCompilerOutput, locate };
