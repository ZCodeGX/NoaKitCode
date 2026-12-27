"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const core = require("../src/core");
const { complete, lookup, organizeImports } = require("../src/complete");
const index = core.buildIndex(path.join(__dirname, "..", "lib"));
const at = (src) => complete(src.replace("|", ""), src.indexOf("|"), index);
const labels = (src) => at(src).map((i) => i.label);

test("índice: familias, paquetes y re-exportaciones", () => {
  assert.ok(index.Str.functions.length >= 5);
  assert.ok(index.math.functions.some((f) => f.name === "sqrt"));
  assert.ok(index.list.functions.some((f) => f.name === "push"));
  assert.equal(index.Str_i64, undefined);
});
test("completa imports con Lib:: (no Base::)", () => {
  const l = labels("import |");
  assert.ok(l.includes("Lib::print") && l.includes("Lib::str::concat"));
});
test("auto-import al sugerir una función no importada", () => {
  const item = at("import Lib::Str;\nfn main() {\n  pri|\n}").find((i) => i.label === "print");
  assert.equal(item.edit.text, "\nimport Lib::print;");
});
test("miembros de paquete, struct y enum", () => {
  assert.ok(labels("fn main() { math.| }").includes("sqrt"));
  assert.deepEqual(labels("struct P { x: i64, y: i64 }\nfn f() { var p: P = P { x: 1, y: 2 }; p.| }"), ["x", "y"]);
  assert.deepEqual(labels("enum C { Rojo, Azul(i64) }\nfn f() { C::| }"), ["Rojo", "Azul"]);
});
test("no sugiere nada en comentarios ni cadenas", () => {
  assert.equal(at("// ho|").length, 0);
  assert.equal(at('var s = "ho|').length, 0);
});
test("firmas y sobrecargas", () => {
  assert.ok(lookup("import Lib::Str;", "Str", index).length >= 5);
  assert.deepEqual(core.callAt("f(a, g(1, 2), ", 14), { name: "f", argument: 2 });
});
test("organizar imports", () => {
  const out = organizeImports('import Lib::Str;\nimport Lib::Str;\nfn main() { print(Str(math.sqrt(2.0))); }', index);
  assert.equal(out, 'import Lib::Str;\nimport Lib::math;\nimport Lib::print;\nfn main() { print(Str(math.sqrt(2.0))); }');
});
