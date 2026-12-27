"use strict";
const vscode = require("vscode");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFile } = require("node:child_process");
const { lint, parseCompilerOutput, locate } = require("./src/analysis");

let live, compiler, output, status, workDir;

const settings = () => vscode.workspace.getConfiguration("noa");
const isNoa = (d) => d.languageId === "noa" && d.uri.scheme === "file";

/** Ruta de noac: ajuste, compilado dentro del proyecto o el del PATH. */
function compilerPath() {
  const configured = settings().get("compilerPath");
  if (configured) return configured;
  const exe = process.platform === "win32" ? "noac.exe" : "noac";
  for (const folder of vscode.workspace.workspaceFolders || []) {
    for (const profile of ["release", "debug"]) {
      const candidate = path.join(folder.uri.fsPath, "target", profile, exe);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return exe;
}

function run(args) {
  return new Promise((resolve) => {
    execFile(compilerPath(), args, { cwd: workDir, timeout: 60000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
      resolve({ ok: !error, missing: error && error.code === "ENOENT", stdout, stderr: stderr || (error ? error.message : "") });
    });
  });
}

const binaryFor = (document) => path.join(workDir,
  crypto.createHash("sha1").update(document.fileName).digest("hex").slice(0, 10) + (process.platform === "win32" ? ".exe" : ""));

function toDiagnostic(document, start, length, message, severity, source) {
  const range = new vscode.Range(document.positionAt(start), document.positionAt(start + length));
  const level = severity === "error" ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning;
  const diagnostic = new vscode.Diagnostic(range, message, level);
  diagnostic.source = source;
  return diagnostic;
}

function liveCheck(document) {
  if (!isNoa(document)) return;
  live.set(document.uri, lint(document.getText()).map((i) => toDiagnostic(document, i.start, i.length, i.message, i.severity, "noa")));
}

const missingCompiler = () => vscode.window.showErrorMessage(
  "No encuentro el compilador noac. Ejecuta «cargo build» o indica su ruta en el ajuste noa.compilerPath.");

/** Ejecuta noac (check o build) y publica sus errores. Devuelve true si no hay errores. */
async function compile(document, mode, extraArgs = []) {
  if (!vscode.workspace.isTrusted) {
    vscode.window.showWarningMessage("Noa: confía en esta carpeta para poder compilar y ejecutar.");
    return false;
  }
  const args = mode === "check" ? ["check", document.fileName] : ["build", document.fileName, "-o", binaryFor(document), ...extraArgs];
  let result = await run(args);
  if (mode === "check" && !result.ok && /comando desconocido/.test(result.stderr)) {
    result = await run(["build", document.fileName, "-o", binaryFor(document)]); // noac sin «check»
  }
  if (result.missing) { missingCompiler(); return false; }

  compiler.clear();
  const found = parseCompilerOutput(result.stderr);
  if (!result.ok && !found.some((f) => f.severity === "error")) {
    found.push({ kind: "Compilador", message: result.stderr.trim() || "noac falló", file: null, line: null, column: null, severity: "error" });
  }
  const byFile = new Map();
  for (const item of found) {
    const target = item.file ? await vscode.workspace.openTextDocument(item.file) : document;
    const where = locate(target.getText(), item);
    const note = where.exact ? "" : " (el compilador no indica la línea)";
    const list = byFile.get(target.uri.toString()) || { uri: target.uri, items: [] };
    list.items.push(toDiagnostic(target, where.start, where.length, `${item.kind}: ${item.message}${note}`, item.severity, "noac"));
    byFile.set(target.uri.toString(), list);
  }
  for (const { uri, items } of byFile.values()) compiler.set(uri, items);

  if (!result.ok) output.appendLine(result.stderr.trim());
  status.text = result.ok ? "$(check) Noa: sin errores" : "$(error) Noa: con errores";
  status.show();
  return result.ok;
}

async function current() {
  const document = vscode.window.activeTextEditor && vscode.window.activeTextEditor.document;
  if (!document || !isNoa(document)) {
    vscode.window.showInformationMessage("Abre un archivo .noa guardado.");
    return null;
  }
  if (document.isDirty && !(await document.save())) return null;
  return document;
}

function terminal(name, command, args, cwd) {
  const task = new vscode.Task({ type: "noa" }, vscode.TaskScope.Workspace, name, "noa", new vscode.ProcessExecution(command, args, { cwd }));
  task.presentationOptions = { clear: true, focus: true, reveal: vscode.TaskRevealKind.Always };
  return vscode.tasks.executeTask(task);
}

async function buildOrExplain(document, extra) {
  const ok = await compile(document, "build", extra);
  if (!ok) {
    vscode.commands.executeCommand("workbench.actions.view.problems");
    vscode.window.showErrorMessage("Noa: corrige los errores antes de continuar.");
  }
  return ok;
}

function onPath(name) {
  return (process.env.PATH || "").split(path.delimiter).some((dir) => fs.existsSync(path.join(dir, name)));
}

const commands = {
  async check(document) {
    if (await compile(document, "check")) vscode.window.setStatusBarMessage("Noa: sin errores", 4000);
    else vscode.commands.executeCommand("workbench.actions.view.problems");
  },
  async build(document) {
    const out = path.join(path.dirname(document.fileName), "target", path.basename(document.fileName, ".noa"));
    if (await buildOrExplain(document, ["-o", out])) vscode.window.showInformationMessage(`Noa: binario en ${out}`);
  },
  async run(document) {
    if (!(await buildOrExplain(document))) return;
    const args = settings().get("programArgs") || [];
    await terminal("Noa: ejecutar", binaryFor(document), args, path.dirname(document.fileName));
  },
  async debug(document) {
    const base = path.join(path.dirname(document.fileName), "target", path.basename(document.fileName, ".noa"));
    if (!(await buildOrExplain(document, ["--emit-nc", `${base}.nc`, "--emit-ll", `${base}.ll`, "--keep-temps"]))) return;
    const choices = ["Ver código intermedio (.nc)", "Ver LLVM (.ll)"];
    const debugger_ = ["lldb", "gdb"].find(onPath);
    if (debugger_) choices.unshift(`Abrir ${debugger_} en la terminal`);
    const choice = await vscode.window.showQuickPick(choices, { placeHolder: "Depurar (noac aún no genera info de líneas: no hay puntos de parada en .noa)" });
    if (!choice) return;
    if (choice.startsWith("Abrir")) {
      const args = debugger_ === "gdb" ? ["-ex", "break main", "--args", binaryFor(document)] : ["-o", "breakpoint set -n main", "--", binaryFor(document)];
      await terminal("Noa: depurar", debugger_, args, path.dirname(document.fileName));
    } else {
      await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(choice.includes(".nc") ? `${base}.nc` : `${base}.ll`), { preview: true });
    }
  },
};

function activate(context) {
  live = vscode.languages.createDiagnosticCollection("noa");
  compiler = vscode.languages.createDiagnosticCollection("noac");
  output = vscode.window.createOutputChannel("Noa");
  status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left);
  status.command = "noa.check";
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), "noa-"));
  context.subscriptions.push(live, compiler, output, status,
    { dispose: () => fs.rmSync(workDir, { recursive: true, force: true }) });

  for (const [name, action] of Object.entries(commands)) {
    context.subscriptions.push(vscode.commands.registerCommand(`noa.${name}`, async () => {
      const document = await current();
      if (document) await action(document);
    }));
  }

  const timers = new Map();
  const autoCheck = (document) => {
    if (isNoa(document) && vscode.workspace.isTrusted && settings().get("checkOnSave")) compile(document, "check");
  };
  context.subscriptions.push(
    vscode.workspace.onDidChangeTextDocument(({ document }) => {
      compiler.delete(document.uri); // el resultado del compilador ya no corresponde al texto
      clearTimeout(timers.get(document.uri.toString()));
      timers.set(document.uri.toString(), setTimeout(() => liveCheck(document), 300));
    }),
    vscode.workspace.onDidOpenTextDocument(liveCheck),
    vscode.workspace.onDidSaveTextDocument(autoCheck),
    vscode.workspace.onDidCloseTextDocument((d) => { live.delete(d.uri); compiler.delete(d.uri); }),
  );
  vscode.workspace.textDocuments.forEach((d) => { liveCheck(d); autoCheck(d); });
}

module.exports = { activate, deactivate() {} };
