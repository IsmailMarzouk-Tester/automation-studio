import { createRequire } from "node:module";
import type * as TS from "typescript";
import type { ManualName } from "./keyword-signatures.ts";
import { StudioError } from "../core/model.ts";
import { scriptRevision } from "../core/test-case.ts";
import { authorTypeFile } from "../core/test-source.ts";
import { acceptsArgumentCount, acceptsTextInput, signatures, isKeyword, usesTestObject, webChecks } from "./keyword-signatures.ts";

const require = createRequire(import.meta.url);
let compiler: typeof TS | undefined;
function loadCompiler(): typeof TS {
  if (compiler) return compiler;
  try { return compiler = require(process.env.STUDIO_TYPESCRIPT_MODULE ?? "typescript") as typeof TS; }
  catch { throw new StudioError("blocked", "Could not load the TypeScript compiler for the Manual editor or recorded smoke draft. Install the workspace dependencies."); }
}

type Range = { start: number; end: number };
export type VariableValue = string | number | boolean;
type TextInput = { input: string };
export type ArgumentValue = VariableValue | null | TextInput;
type LiteralArgument = Range & { value: ArgumentValue };

export type ScriptRow =
  | (Range & { kind: "code"; text: string })
  | (Range & { kind: "keyword"; name: ManualName; arguments: LiteralArgument[] })
  | (Range & { kind: "variable"; name: string; initial: Range & { value: VariableValue } })
  | (Range & { kind: "block"; label: string; text: string; closes: boolean; firstStatement?: number });

type NestedRow = ScriptRow & { depth?: number };

export type ScriptView = {
  revision: string;
  rows: NestedRow[];
  diagnostic?: string;
  body?: { receiver: string; start: number; close: number };
};

export type StepWrapper = { kind: "if"; condition: string } | { kind: "repeat"; times: number } | { kind: "try" };

export { scriptRevision } from "../core/test-case.ts";

const formStateKeywords = new Set<ManualName>(["getValue", "verifyElementNotChecked", "verifyElementEnabled", "verifyElementDisabled",
  "verifyElementEditable", "verifyElementNotEditable", "verifyElementPresent", "verifyElementNotPresent"]);
const textAndAttributeKeywords = new Set<ManualName>(["verifyTextContains", "verifyTextNotContains", "verifyElementHasAttribute", "verifyElementNotHasAttribute"]);

function portableTypeImports(source: string) {
  const ts = loadCompiler();
  const file = ts.createSourceFile("Test Case.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  return file.statements.flatMap(node => {
    if (!ts.isImportDeclaration(node) || !node.importClause?.isTypeOnly || !ts.isStringLiteral(node.moduleSpecifier)) return [];
    const match = /^((?:\.\.\/)+Include\/studio\/)test-api-v(\d+)\.d\.ts$/.exec(node.moduleSpecifier.text);
    return match ? [{ start: node.moduleSpecifier.getStart(file) + 1, end: node.moduleSpecifier.end - 1,
      prefix: match[1], version: Number(match[2]), path: node.moduleSpecifier.text }] : [];
  });
}

export function usesCurrentCaseTypes(source: string) {
  return source.includes(authorTypeFile) && portableTypeImports(source).some(entry => entry.path === entry.prefix + authorTypeFile);
}

function getTestFunction(file: TS.SourceFile) {
  const ts = loadCompiler();
  for (const node of file.statements) {
    if (ts.isFunctionDeclaration(node) && node.modifiers?.some(m => m.kind === ts.SyntaxKind.DefaultKeyword)) {
      return node;
    }
    if (!ts.isExportAssignment(node) || node.isExportEquals) continue;
    const expression = node.expression;
    if (ts.isArrowFunction(expression) || ts.isFunctionExpression(expression)) return expression;
    if (!ts.isIdentifier(expression)) return;
    for (const statement of file.statements) {
      if (!ts.isVariableStatement(statement) || !(statement.declarationList.flags & ts.NodeFlags.Const)) continue;
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name) || declaration.name.text !== expression.text) continue;
        const candidate = declaration.initializer;
        if (candidate && (ts.isArrowFunction(candidate) || ts.isFunctionExpression(candidate))) return candidate;
      }
    }
  }
}

function literal(argument: TS.Expression, input: TS.SourceFile, scalar = false): (Range & { value: VariableValue | null }) | undefined {
  const ts = loadCompiler();
  const range = { start: argument.getStart(input), end: argument.end };
  if (ts.isStringLiteral(argument) || ts.isNoSubstitutionTemplateLiteral(argument)) {
    return { ...range, value: argument.text };
  }
  if (ts.isNumericLiteral(argument)) {
    const value = Number(argument.text);
    if (Number.isFinite(value)) return { ...range, value };
  }
  if (scalar) {
    if (argument.kind === ts.SyntaxKind.NullKeyword) return { ...range, value: null };
    if (argument.kind === ts.SyntaxKind.TrueKeyword || argument.kind === ts.SyntaxKind.FalseKeyword)
      return { ...range, value: argument.kind === ts.SyntaxKind.TrueKeyword };
    if (ts.isPrefixUnaryExpression(argument) && argument.operator === ts.SyntaxKind.MinusToken &&
        ts.isNumericLiteral(argument.operand) && /^-\s*$/.test(input.text.slice(range.start, argument.operand.getStart(input)))) {
      const value = -Number(argument.operand.text);
      if (Number.isFinite(value)) return { ...range, value };
    }
  }
}

function asRow(node: TS.Statement, receiver: string, file: TS.SourceFile): ScriptRow {
  const ts = loadCompiler();
  const range = { start: node.getStart(file), end: node.end };
  const code: ScriptRow = { ...range, kind: "code", text: file.text.slice(range.start, range.end) };
  if (ts.isVariableStatement(node) && !node.modifiers?.length && (node.declarationList.flags & ts.NodeFlags.Const) &&
      node.declarationList.declarations.length === 1) {
    const { name, initializer } = node.declarationList.declarations[0];
    if (ts.isIdentifier(name) && initializer) {
      const boolean = initializer.kind === ts.SyntaxKind.TrueKeyword || initializer.kind === ts.SyntaxKind.FalseKeyword;
      const initial = boolean
        ? { start: initializer.getStart(file), end: initializer.end, value: initializer.kind === ts.SyntaxKind.TrueKeyword }
        : literal(initializer, file);
      if (initial && initial.value !== null) return { ...range, kind: "variable", name: name.text, initial: { ...initial, value: initial.value } };
    }
  }
  if (!ts.isExpressionStatement(node) || !ts.isAwaitExpression(node.expression)) return code;
  const call = node.expression.expression;
  if (!ts.isCallExpression(call) || call.questionDotToken || call.typeArguments) return code;
  const member = call.expression;
  if (!ts.isPropertyAccessExpression(member) || member.questionDotToken) return code;
  const owner = member.expression;
  const service = ts.isPropertyAccessExpression(owner) && !owner.questionDotToken && ["ws", "mobile", "windows"].includes(owner.name.text);
  const root = service ? owner.expression : owner;
  const name = (service ? owner.name.text + "." : "") + member.name.text;
  if (!ts.isIdentifier(root) || root.text !== receiver || !isKeyword(name)) return code;
  const signature = signatures[name] as readonly string[];
  if (!acceptsArgumentCount(name, call.arguments.length)) return code;
  const args: LiteralArgument[] = [];
  for (const [index, expression] of call.arguments.entries()) {
    if (acceptsTextInput(name, index) && ts.isCallExpression(expression)) {
      const text = expression.getText(file);
      const prefix = receiver + ".inputText(";
      const match = text.startsWith(prefix) && /^"([A-Za-z_][A-Za-z0-9_]*)"\)$/.exec(text.slice(prefix.length));
      if (!match) return code;
      args.push({ start: expression.getStart(file), end: expression.end, value: { input: match[1] } });
      continue;
    }
    const value = literal(expression, file, signature[index] === "scalar");
    if (!value || (signature[index] !== "scalar" && typeof value.value !== signature[index])) return code;
    args.push(value);
  }
  return { ...range, kind: "keyword", name, arguments: args };
}

function declaresReceiver(node: TS.Node, receiver: string): boolean {
  const ts = loadCompiler();
  if ((ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isBindingElement(node) ||
      ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isEnumDeclaration(node)) &&
      node.name && ts.isIdentifier(node.name) && node.name.text === receiver) return true;
  return ts.forEachChild(node, child => declaresReceiver(child, receiver) || undefined) ?? false;
}

export function objectReferences(source: string, id: string): number[] {
  const ts = loadCompiler();
  const filename = "object-references.ts";
  const file = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const fn = getTestFunction(file);
  const receiver = fn?.parameters[0]?.name;
  if (!fn?.body || !receiver || !ts.isIdentifier(receiver)) return [];
  const options = { noLib: true, noResolve: true, types: [] };
  const host = ts.createCompilerHost(options);
  host.getSourceFile = name => name === filename ? file : undefined;
  const checker = ts.createProgram([filename], options, host).getTypeChecker();
  const symbol = checker.getSymbolAtLocation(receiver);
  if (!symbol) return [];
  const lines: number[] = [];
  function visit(node: TS.Node) {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const owner = node.expression.expression;
      const native = ts.isPropertyAccessExpression(owner) && ["mobile", "windows"].includes(owner.name.text);
      const root = native ? owner.expression : owner;
      const name = node.expression.name.text;
      const usesObject = native ? name !== "back" && isKeyword(owner.name.text + "." + name) : usesTestObject(name);
      const target = node.arguments[0];
      if (usesObject && ts.isIdentifier(root) && checker.getSymbolAtLocation(root) === symbol &&
          target && ts.isStringLiteralLike(target) && target.text === id) {
        lines.push(file.getLineAndCharacterOfPosition(target.getStart(file)).line + 1);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(fn.body);
  return [...new Set(lines)];
}

function manualRows(body: TS.Block, receiver: string, file: TS.SourceFile): NestedRow[] {
  const ts = loadCompiler();
  const rows: NestedRow[] = [];
  function group(label: string, block: TS.Block, depth: number, header = "", start = block.getStart(file)) {
    const brace = block.getStart(file);
    rows.push({ kind: "block", label, text: header, closes: false, start, end: brace + 1, depth });
    for (const child of block.statements) visit(child, depth + 1);
    rows.push({ kind: "block", label, text: "", closes: true, start: block.end - 1, end: block.end, depth,
      firstStatement: block.statements[0]?.getStart(file) });
  }
  function visit(node: TS.Statement, depth: number) {
    const start = node.getStart(file);
    if (ts.isIfStatement(node) && ts.isBlock(node.thenStatement) &&
        (!node.elseStatement || ts.isBlock(node.elseStatement)) && !declaresReceiver(node, receiver)) {
      group("If", node.thenStatement, depth, node.expression.getText(file), start);
      if (node.elseStatement) group("Else", node.elseStatement, depth);
      return;
    }
    if ((ts.isForStatement(node) || ts.isForOfStatement(node) || ts.isForInStatement(node) || ts.isWhileStatement(node)) &&
        ts.isBlock(node.statement) && !declaresReceiver(node, receiver)) {
      group(ts.isWhileStatement(node) ? "While" : "For", node.statement, depth,
        file.text.slice(start, node.statement.getStart(file)).trim(), start);
      return;
    }
    if (ts.isTryStatement(node) && !declaresReceiver(node, receiver)) {
      group("Try", node.tryBlock, depth, "", start);
      if (node.catchClause) group("Catch", node.catchClause.block, depth,
        node.catchClause.variableDeclaration?.getText(file), node.catchClause.getStart(file));
      if (node.finallyBlock) group("Finally", node.finallyBlock, depth);
      return;
    }
    const row = asRow(node, receiver, file);
    rows.push(depth ? { ...row, depth } : row);
  }
  for (const node of body.statements) visit(node, 0);
  return rows;
}

export function analyzeScript(source: string): ScriptView {
  const ts = loadCompiler();
  const revision = scriptRevision(source);
  const compilerOptions = { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext };
  const transpile = ts.transpileModule(source, { compilerOptions, fileName: "Test Case.ts", reportDiagnostics: true });
  const diagnostic = transpile.diagnostics?.find(item => item.category === ts.DiagnosticCategory.Error);
  const opaque = (message: string): ScriptView => ({
    revision, rows: [{ kind: "code", start: 0, end: source.length, text: source }], diagnostic: message
  });
  if (diagnostic) return opaque(ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));

  const input = ts.createSourceFile("Test Case.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const fn = getTestFunction(input);
  const receiver = fn?.parameters[0]?.name;
  if (!fn?.body || !ts.isBlock(fn.body) || !receiver || !ts.isIdentifier(receiver)) {
    return opaque("Use a default-exported test function with a named WebUI parameter and a block body.");
  }
  let start = fn.body.getStart(input) + 1;
  for (const node of fn.body.statements) {
    if (!ts.isExpressionStatement(node) || !ts.isStringLiteral(node.expression)) break;
    start = node.end;
  }

  return {
    revision,
    rows: manualRows(fn.body, receiver.text, input),
    body: { receiver: receiver.text, start, close: fn.body.end - 1 }
  };
}

function currentView(source: string, revision: string): ScriptView {
  const view = analyzeScript(source);
  if (view.revision !== revision) throw new StudioError("invalid", "The script changed. Reload the current Manual view before editing.");
  return view;
}

function replaceRange(source: string, range: Range, text: string): string {
  return source.slice(0, range.start) + text + source.slice(range.end);
}

function validLiteral(value: unknown, type: string): value is ArgumentValue {
  if (type === "scalar") return value === null || typeof value === "boolean" || typeof value === "string" || Number.isFinite(value);
  return typeof value === type && (typeof value !== "number" || (Number.isFinite(value) && value >= 0));
}

function isTextInput(value: unknown): value is TextInput {
  return !!value && typeof value === "object" && Object.hasOwn(value, "input") &&
    typeof (value as TextInput).input === "string" && /^[A-Za-z_][A-Za-z0-9_]*$/.test((value as TextInput).input);
}

function validArgument(name: ManualName, index: number, value: unknown) {
  return validLiteral(value, signatures[name][index]) || (acceptsTextInput(name, index) && isTextInput(value));
}

function argumentSource(receiver: string, value: unknown) {
  return isTextInput(value) ? receiver + ".inputText(" + JSON.stringify(value.input) + ")" : JSON.stringify(value);
}

function upgradeDeclaration(source: string, required: number) {
  if (required <= 1 || !source.includes("Include/studio/test-api-v")) return source;
  for (const reference of portableTypeImports(source).reverse()) {
    if (reference.version < required) source = replaceRange(source, reference, reference.prefix + authorTypeFile);
  }
  return source;
}

export function updateVariable(source: string, revision: string, index: number, value: VariableValue): string {
  const row = currentView(source, revision).rows[index];
  if (row?.kind !== "variable" || typeof value !== typeof row.initial.value ||
      (typeof value !== "boolean" && !validLiteral(value, typeof row.initial.value))) {
    throw new StudioError("invalid", "Choose a local variable and retain its current literal type.");
  }
  return value === row.initial.value ? source : replaceRange(source, row.initial, JSON.stringify(value));
}

export function updateKeywordArgument(source: string, revision: string, rowIndex: number, argumentIndex: number, value: ArgumentValue): string {
  const view = currentView(source, revision);
  const row = view.rows[rowIndex];
  const argument = row?.kind === "keyword" ? row.arguments[argumentIndex] : undefined;
  if (!view.body || row?.kind !== "keyword" || !argument) throw new StudioError("invalid", "This Manual view argument is unavailable.");
  if (!validArgument(row.name, argumentIndex, value)) {
    throw new StudioError("invalid", "The argument must retain its supported literal type.");
  }
  if (argument.value === value) return source;
  const edited = replaceRange(source, argument, argumentSource(view.body.receiver, value));
  return isTextInput(value) ? upgradeDeclaration(edited, Object.hasOwn(webChecks, row.name) ? 8 : 7) : edited;
}

export function updateKeywordArguments(source: string, revision: string, rowIndex: number, values: readonly ArgumentValue[]): string {
  const view = currentView(source, revision);
  const row = view.rows[rowIndex];
  if (!view.body || row?.kind !== "keyword" || row.arguments.length !== values.length) {
    throw new StudioError("invalid", "This Manual view step is unavailable.");
  }
  let modified = source;
  for (let index = row.arguments.length - 1; index >= 0; index--) {
    const argument = row.arguments[index];
    const value = values[index];
    if (!validArgument(row.name, index, value)) throw new StudioError("invalid", "Each argument must retain its supported literal type.");
    if (value !== argument.value) modified = replaceRange(modified, argument, argumentSource(view.body.receiver, value));
  }
  return values.some(isTextInput) ? upgradeDeclaration(modified, Object.hasOwn(webChecks, row.name) ? 8 : 7) : modified;
}

function lineIndent(source: string, position: number): string | undefined {
  const line = source.slice(source.lastIndexOf("\n", position - 1) + 1, position);
  return /^[ \t]*$/.test(line) ? line : undefined;
}

export function insertVariable(source: string, revision: string, name: string, value: VariableValue): string {
  const ts = loadCompiler();
  const view = currentView(source, revision);
  if (!view.body || !/^[A-Za-z_$][\w$]*$/.test(name) ||
      !["boolean", "number", "string"].includes(typeof value) ||
      (typeof value === "number" && !validLiteral(value, "number"))) {
    throw new StudioError("invalid", "Use a valid variable name and a supported literal value.");
  }
  const file = ts.createSourceFile("Test Case.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const isUsed = (node: TS.Node): boolean => (ts.isIdentifier(node) && node.text === name) ||
    (ts.forEachChild(node, child => isUsed(child) || undefined) ?? false);
  if (isUsed(file)) throw new StudioError("invalid", "This variable name is already used in the script.");
  const at = view.body.start;
  const first = view.rows[0];
  const baseIndent = lineIndent(source, view.body.close) ?? "";
  const indent = (first && lineIndent(source, first.start)) || baseIndent + "  ";
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  const statement = `const ${name} = ${JSON.stringify(value)};`;
  const alreadyNewline = /^[ \t]*\r?\n/.test(source.slice(at));
  const suffixIndent = source.slice(at, view.body.close).trim() ? indent : baseIndent;
  const inserted = newline + indent + statement + (alreadyNewline ? "" : newline + suffixIndent);
  const modified = replaceRange(source, { start: at, end: at }, inserted);
  const parsed = analyzeScript(modified);
  if (parsed.diagnostic || !parsed.rows.some(row => row.kind === "variable" && row.name === name)) {
    throw new StudioError("invalid", "Use a valid TypeScript variable name.");
  }
  return modified;
}

export function wrapKeyword(source: string, revision: string, index: number, wrapper: StepWrapper): string {
  const row = currentView(source, revision).rows[index];
  if (row?.kind !== "keyword") throw new StudioError("invalid", "Select an editable step to wrap.");
  let header: string;
  let end = "}";
  switch (wrapper.kind) {
    case "if":
      if (!/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)?$/.test(wrapper.condition)) {
        throw new StudioError("invalid", "Use a boolean identifier or a variable such as vars.enabled.");
      }
      header = `if (${wrapper.condition}) {`;
      break;
    case "repeat":
      if (!Number.isSafeInteger(wrapper.times) || wrapper.times < 1 || wrapper.times > 1000) {
        throw new StudioError("invalid", "Repeat count must be a whole number from 1 to 1000.");
      }
      header = `for (let repeatIndex = 0; repeatIndex < ${wrapper.times}; repeatIndex++) {`;
      break;
    case "try":
      header = "try {";
      end = "} finally {}";
      break;
    default: throw new StudioError("invalid", "Unsupported control flow.");
  }
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  const indent = lineIndent(source, row.start) ?? "  ".repeat((row.depth ?? 0) + 1);
  const step = source.slice(row.start, row.end);
  const changed = replaceRange(source, row, `${header}${newline}${indent}  ${step}${newline}${indent}${end}`);
  if (analyzeScript(changed).diagnostic) throw new StudioError("invalid", "The control flow must form valid TypeScript.");
  return changed;
}

export function insertKeyword(source: string, revision: string, before: number, name: string, args: readonly unknown[]): string {
  const view = currentView(source, revision);
  if (!view.body || !Number.isSafeInteger(before) || before < 0 || before > view.rows.length || !isKeyword(name)) {
    throw new StudioError("invalid", "Choose an available keyword and a valid insertion point.");
  }
  if (!acceptsArgumentCount(name, args.length) ||
      !args.every((value, index) => validArgument(name, index, value))) {
    throw new StudioError("invalid", "The supplied arguments do not match the keyword signature.");
  }
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  const receiver = view.body.receiver;
  const statement = "await " + receiver + "." + name + "(" + args.map(value => argumentSource(receiver, value)).join(", ") + ");";
  const next = view.rows[before];
  if (next?.kind === "block" && !next.closes) {
    throw new StudioError("invalid", "Insert before a step or at the end of a block.");
  }
  const at = next?.start ?? view.body.close;
  const indent = lineIndent(source, at);
  const closesBlock = !next || next.kind === "block";
  const firstStatement = next?.kind === "block" ? next.firstStatement : view.rows[0]?.start;
  const fallbackIndent = next ? "  ".repeat((next.depth ?? 0) + 1) : "";
  let inserted = closesBlock ? newline + fallbackIndent + "  " + statement + newline + fallbackIndent : statement + " ";
  if (indent !== undefined) {
    const firstIndent = firstStatement === undefined ? undefined : lineIndent(source, firstStatement);
    const extraIndent = firstIndent?.startsWith(indent) && firstIndent.length > indent.length ? firstIndent.slice(indent.length) : "  ";
    inserted = (closesBlock ? extraIndent : "") +
      statement + newline + indent;
  }
  const edited = replaceRange(source, { start: at, end: at }, inserted);
  const required = name.startsWith("windows.") ? 6 : textAndAttributeKeywords.has(name) ? 5 : formStateKeywords.has(name) ? 4 : name === "takeScreenshot" ? 3 : name.startsWith("mobile.") ? 2 : 1;
  return upgradeDeclaration(edited, Object.hasOwn(webChecks, name) ? 8 : args.some(isTextInput) ? 7 : required);
}

export function removeKeyword(source: string, revision: string, index: number): string {
  const row = currentView(source, revision).rows[index];
  if (row?.kind !== "keyword") throw new StudioError("invalid", "Edit custom code in Script view.");
  return replaceRange(source, row, "");
}

export function moveKeyword(source: string, revision: string, from: number, to: number): string {
  const { rows } = currentView(source, revision);
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || !rows[from] || !rows[to]) {
    throw new StudioError("invalid", "Choose valid Manual view steps.");
  }
  const start = Math.min(from, to);
  const end = Math.max(from, to);
  const affected = rows.slice(start, end + 1);
  if (affected.some(row => row.kind !== "keyword")) {
    throw new StudioError("invalid", "Reorder across custom code in Script view.");
  }
  if (from === to) return source;
  const statements = affected.map(row => source.slice(row.start, row.end));
  statements.splice(to - start, 0, ...statements.splice(from - start, 1));
  // Apply right to left so earlier source ranges stay valid.
  let updated = source;
  for (let index = affected.length - 1; index >= 0; index--) {
    updated = replaceRange(updated, affected[index], statements[index]);
  }
  return updated;
}
