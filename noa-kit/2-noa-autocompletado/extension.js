"use strict";
const vscode = require("vscode");
const fs = require("node:fs");
const path = require("node:path");
const core = require("./src/core");
const { complete, lookup, organizeImports } = require("./src/complete");

let index = {};

/** lib/ del ajuste, de la carpeta abierta o, si no, la copia incluida. */
function loadIndex() {
  const configured = vscode.workspace.getConfiguration("noa").get("libPath");
  const candidates = [configured, ...(vscode.workspace.workspaceFolders || []).map((f) => path.join(f.uri.fsPath, "lib")), path.join(__dirname, "lib")];
  for (const dir of candidates) {
    if (!dir || !fs.existsSync(path.join(dir, "print.noa"))) continue;
    try { index = core.buildIndex(dir); return; } catch (error) { console.error("noa: no se pudo leer", dir, error); }
  }
  index = {};
}

const KIND = { function: "Function", module: "Module", variable: "Variable", struct: "Struct", enum: "Enum", field: "Field", type: "TypeParameter", keyword: "Keyword" };
const selector = { language: "noa" };

function wordAt(document, position) {
  const range = document.getWordRangeAtPosition(position, /[A-Za-z_]\w*(\.[A-Za-z_]\w*)?/);
  return range && document.getText(range);
}

function activate(context) {
  loadIndex();
  const sub = (d) => context.subscriptions.push(d);
  sub(vscode.workspace.onDidChangeConfiguration((e) => e.affectsConfiguration("noa.libPath") && loadIndex()));
  sub(vscode.workspace.onDidSaveTextDocument((d) => d.fileName.endsWith(".noa") && loadIndex()));

  sub(vscode.languages.registerCompletionItemProvider(selector, {
    provideCompletionItems(document, position) {
      return complete(document.getText(), document.offsetAt(position), index).map((c) => {
        const item = new vscode.CompletionItem(c.label, vscode.CompletionItemKind[KIND[c.kind]]);
        item.insertText = new vscode.SnippetString(c.insert);
        item.detail = c.source ? `${c.detail}  (${c.source})` : c.detail;
        item.sortText = `${c.sort || "0"}-${c.label}`;
        if (c.replaceLength !== undefined) item.range = new vscode.Range(position.translate(0, -c.replaceLength), position);
        else if (c.label.includes(".")) item.filterText = c.label;
        if (c.edit) item.additionalTextEdits = [vscode.TextEdit.insert(document.positionAt(c.edit.offset), c.edit.text)];
        return item;
      });
    },
  }, ".", ":"));

  sub(vscode.languages.registerHoverProvider(selector, {
    provideHover(document, position) {
      const name = wordAt(document, position);
      if (!name) return;
      const found = lookup(document.getText(), name, index);
      if (!found.length) return;
      const md = new vscode.MarkdownString();
      md.appendCodeblock(found.map((f) => `fn ${core.signature(f.fn, f.label)}`).join("\n"), "noa");
      md.appendMarkdown(found[0].module ? `\`import Lib::${found[0].module};\`` : "Función de este archivo");
      return new vscode.Hover(md);
    },
  }));

  sub(vscode.languages.registerSignatureHelpProvider(selector, {
    provideSignatureHelp(document, position) {
      const call = core.callAt(document.getText(), document.offsetAt(position));
      if (!call) return;
      const found = lookup(document.getText(), call.name, index);
      if (!found.length) return;
      const help = new vscode.SignatureHelp();
      help.signatures = found.map((f) => {
        const info = new vscode.SignatureInformation(core.signature(f.fn, f.label));
        info.parameters = f.fn.params.map((p) => new vscode.ParameterInformation(`${p.name}: ${p.type}`));
        return info;
      });
      help.activeSignature = Math.max(0, found.findIndex((f) => f.fn.params.length > call.argument));
      help.activeParameter = call.argument;
      return help;
    },
  }, "(", ","));

  sub(vscode.languages.registerDefinitionProvider(selector, {
    async provideDefinition(document, position) {
      const name = wordAt(document, position);
      if (!name) return;
      const doc = core.parseDocument(document.getText());
      const here = [...doc.functions, ...doc.structs, ...doc.enums, ...doc.variables].find((s) => s.name === name);
      if (here) return new vscode.Location(document.uri, document.positionAt(here.offset));
      const found = lookup(document.getText(), name, index).find((f) => f.fn.file);
      if (!found) return;
      const target = await vscode.workspace.openTextDocument(found.fn.file);
      return new vscode.Location(target.uri, target.positionAt(found.fn.offset));
    },
  }));

  sub(vscode.languages.registerDocumentSymbolProvider(selector, {
    provideDocumentSymbols(document) {
      const doc = core.parseDocument(document.getText());
      return [["functions", "Function"], ["structs", "Struct"], ["enums", "Enum"]].flatMap(([key, kind]) => doc[key].map((s) => {
        const start = document.positionAt(s.offset);
        const range = new vscode.Range(start, start.translate(0, s.name.length));
        return new vscode.DocumentSymbol(s.name, "", vscode.SymbolKind[kind], range, range);
      }));
    },
  }));

  sub(vscode.languages.registerCodeActionsProvider(selector, {
    provideCodeActions(document, range) {
      const name = wordAt(document, range.start);
      if (!name) return [];
      const doc = core.parseDocument(document.getText());
      const [a, b] = name.split(".");
      if (doc.functions.some((f) => f.name === name) || core.importedFunctions(doc, index).some((i) => i.label === name)) return [];
      return core.modulesFor(index, b || a, b ? a : null).slice(0, 3).map((module) => {
        const edit = core.importEdit(document.getText(), module);
        if (!edit) return null;
        const action = new vscode.CodeAction(`Añadir import Lib::${module};`, vscode.CodeActionKind.QuickFix);
        action.edit = new vscode.WorkspaceEdit();
        action.edit.insert(document.uri, document.positionAt(edit.offset), edit.text);
        return action;
      }).filter(Boolean);
    },
  }));

  sub(vscode.commands.registerTextEditorCommand("noa.organizeImports", (editor, builder) => {
    const source = editor.document.getText();
    const result = organizeImports(source, index);
    if (result !== source) builder.replace(new vscode.Range(editor.document.positionAt(0), editor.document.positionAt(source.length)), result);
  }));
}

module.exports = { activate, deactivate() {} };
