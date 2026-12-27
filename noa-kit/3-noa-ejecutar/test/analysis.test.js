"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { lint, parseCompilerOutput, locate } = require("../src/analysis");
const msgs = (s) => lint(s).map((i) => `${i.severity}:${i.message}`);

test("código correcto no genera avisos", () => {
  assert.deepEqual(msgs('import Lib::print;\nimport Lib::Str;\nfn f(a: i64) -> i64 { return a; }\nfn main() {\n  var mut i: i64 = 0;\n  i = i + 1;\n  var n = f(i);\n  print(f"n = {n}\\n");\n  print(Str(n));\n}\n'), []);
});
test("avisos amarillos", () => {
  const m = msgs("import Lib::abs;\nfn f(a: i64) {}\nfn main() {\n  var x = 1;\n  var mut y = 2;\n  f(y + 1);\n}\n");
  assert.ok(m.includes("warning:La variable «x» no se usa"));
  assert.ok(m.includes("warning:«y» es «mut» pero nunca se reasigna"));
  assert.ok(m.includes("warning:El parámetro «a» no se usa"));
  assert.ok(m.includes("warning:Import sin usar: Lib::abs"));
});
test("errores rojos de estructura, ignorando cadenas y comentarios", () => {
  assert.deepEqual(msgs('fn main() { // }\n'), ["error:«{» sin cerrar"]);
  assert.ok(msgs('fn main() { var s = "}; }').some((x) => x.includes("Cadena sin cerrar")));
});
test("falta de ; se marca en la línea anterior", () => {
  const src = "fn main() {\n    var x: i64 = 1\n    var y = 2;\n}\n";
  const [d] = parseCompilerOutput("error[ErrorSyntax]: Esperaba Semicolon, encontré Var (línea 3, columna 5)\n");
  const w = locate(src, d);
  assert.equal(src.slice(w.start, w.start + w.length), "var x: i64 = 1");
});
test("errores sin línea se localizan por el nombre", () => {
  const src = "fn main() {\n  var x = 1;\n  x = 2;\n}\n";
  const [d] = parseCompilerOutput("error[ErrorType]: No se puede asignar a variable inmutable 'x'");
  assert.equal(locate(src, d).start, src.indexOf("x = 2"));
});
test("una variable usada como final de un rango cuenta como usada", () => {
  assert.deepEqual(msgs("fn main() {\n  var n = 3;\n  for i in 0..n { var _x = i; }\n}\n"), []);
});
