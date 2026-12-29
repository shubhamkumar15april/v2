// Writes the API inventory: for every operation of the contract its business operation, owning service in both
// backends, callers in the web app, permissions and schemas. Everything is read from the source, nothing by hand:
//   npm --prefix apps/web run api:inventory            (writes gitignore/docs/architecture/api-inventory.{md,json})
//   npm --prefix apps/web run api:inventory -- --check (only reports gaps; exit code 1 when there are any)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const web = path.join(root, "apps/web/src");
const modules = path.join(root, "apps/api/src/Modules");
const outDir = path.join(root, "gitignore/docs/architecture");
const readJson = (file) => JSON.parse(fs.readFileSync(path.join(root, "packages/api-contract", file), "utf8"));
const posix = (file) => path.relative(root, file).split(path.sep).join("/");

function* files(dir, pattern, skip = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!skip.includes(entry.name)) yield* files(full, pattern, skip);
    } else if (pattern.test(entry.name)) yield full;
  }
}
const parse = (file) => ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
const lineOf = (node) => node.getSourceFile().getLineAndCharacterOfPosition(node.getStart()).line + 1;
const property = (object, name) =>
  object.properties.find((p) => p.name && p.name.getText().replace(/["']/g, "") === name);

// --- The contract ---------------------------------------------------------------------------------------------------
const contract = readJson("openapi.json");
const permissions = readJson("permissions.json");
const permissionOf = new Map(Object.entries(permissions.operations));

const schemaName = (schema) => {
  if (!schema) return "";
  if (schema.$ref) return schema.$ref.split("/").pop();
  if (schema.type === "array") return `${schemaName(schema.items) || "object"}[]`;
  return schema.type ? String(schema.type) : "inline";
};
const contentSchema = (content) =>
  content
    ? Object.entries(content)
        .map(([type, { schema }]) => (type.includes("json") ? schemaName(schema) || "json" : type))
        .join(" / ")
    : "";
const words = (id) => id.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());

const operations = [];
for (const [route, item] of Object.entries(contract.paths)) {
  for (const [method, op] of Object.entries(item)) {
    if (!["get", "post", "put", "patch", "delete"].includes(method)) continue;
    const short = route.replace(/^\/api\/v1/, "");
    const ok = Object.entries(op.responses).filter(([status]) => status.startsWith("2"));
    operations.push({
      key: `${method.toUpperCase()} ${short}`,
      method: method.toUpperCase(),
      path: short,
      operationId: op.operationId,
      business: op.summary ?? words(op.operationId),
      domain: op.tags?.[0] ?? "",
      access: op["x-forge-access"].policy ?? op["x-forge-access"],
      roles: op["x-forge-access"].roles ?? [],
      permission: permissionOf.get(`${method.toUpperCase()} ${short}`) ?? "",
      exposure: op["x-forge-exposure"],
      rate: op["x-forge-rate-limit"],
      idempotent: (op.parameters ?? []).some((p) => p.$ref?.endsWith("/IdempotencyKey")),
      ifMatch: (op.parameters ?? []).some((p) => p.$ref?.endsWith("/IfMatch")),
      paged: (op.parameters ?? []).some((p) => p.name === "cursor"),
      request: contentSchema(op.requestBody?.content),
      response: ok.map(([status, r]) => `${status} ${contentSchema(r.content) || "empty"}`).join(", "),
      errors: Object.keys(op.responses).filter((status) => !status.startsWith("2")),
      bff: null,
      dotnet: null,
      callers: [],
      includedBy: [],
    });
  }
}
const byKey = new Map(operations.map((op) => [op.key, op]));

// --- The BFF: route objects { method, path, handler } ---------------------------------------------------------------
const undocumented = [];
const handlers = new Map();
const routeCode = new Map();
for (const file of files(path.join(web, "server"), /\.ts$/)) {
  const visit = (node) => {
    if (ts.isObjectLiteralExpression(node)) {
      const [method, route] = ["method", "path"].map((name) => property(node, name)?.initializer);
      if (
        method &&
        route &&
        ts.isStringLiteralLike(method) &&
        ts.isStringLiteralLike(route) &&
        property(node, "access")
      ) {
        const key = `${method.text} ${route.text}`;
        const handler = property(node, "handler");
        const name =
          handler && ts.isPropertyAssignment(handler) && ts.isIdentifier(handler.initializer)
            ? handler.initializer.text
            : "inline";
        const place = `${posix(file)}:${lineOf(node)}`;
        const op = byKey.get(key);
        if (!op) undocumented.push(`BFF ${key} (${place})`);
        else if (op.bff) undocumented.push(`BFF ${key} is declared twice (${op.bff}, ${place})`);
        else op.bff = place;
        if (name !== "inline") handlers.set(name, [...(handlers.get(name) ?? []), key]);
        if (op) op.handler = name;
        if (handler) routeCode.set(key, { file, node: handler });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(parse(file));
}

// --- .NET: api.MapGet("/path", …) ------------------------------------------------------------------------------------
for (const file of files(modules, /\.cs$/, ["bin", "obj"])) {
  const text = fs.readFileSync(file, "utf8");
  const constant = /const string Root = "([^"]+)"/.exec(text)?.[1];
  for (const match of text.matchAll(/\.Map(Get|Post|Put|Patch|Delete)\(\s*(Root\b|\$?"[^"]+")/g)) {
    const address =
      match[2] === "Root"
        ? constant
        : match[2].startsWith("$")
          ? match[2].slice(2, -1).replace("{Root}", constant).replaceAll("{{", "{").replaceAll("}}", "}")
          : match[2].slice(1, -1);
    const route = address.replace(/^\/api\/v1/, "").replace(/\{(\w+):\w+\}/g, "{$1}");
    const key = `${match[1].toUpperCase()} ${route}`;
    const place = `${posix(file)}:${text.slice(0, match.index).split("\n").length}`;
    const op = byKey.get(key);
    if (!op) undocumented.push(`.NET ${key} (${place})`);
    else {
      op.dotnet = place;
      const rest = text.slice(match.index + 1);
      const code = rest.slice(0, rest.search(/\.Map(Get|Post|Put|Patch|Delete)\(|\n {4}private static |$(?![\s\S])/));
      op.dotnetNeeds = {
        idempotent: /IdempotencyKey\(|"Idempotency-Key"/.test(code),
        ifMatch: /IfMatch|RequireVersion|MatchVersion/.test(code),
      };
    }
  }
}

// --- Idempotency-Key and If-Match: what the code asks for ------------------------------------------------------------
// From a route's handler, through the functions it calls (followed by their imports), to the two shared helpers.
const serverFiles = new Map();
function serverFile(file) {
  if (serverFiles.has(file)) return serverFiles.get(file);
  const info = { functions: new Map(), imports: new Map() };
  serverFiles.set(file, info);
  const locate = (from) => {
    const start = from.startsWith("@/") ? path.join(web, from.slice(2)) : path.resolve(path.dirname(file), from);
    return [`${start}.ts`, path.join(start, "index.ts")].find((f) => fs.existsSync(f));
  };
  for (const statement of parse(file).statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name) info.functions.set(statement.name.text, statement);
    else if (ts.isVariableStatement(statement)) {
      for (const d of statement.declarationList.declarations) {
        if (d.initializer) info.functions.set(d.name.getText(), d.initializer);
      }
    } else if ((ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) && statement.moduleSpecifier) {
      const names = ts.isImportDeclaration(statement) ? statement.importClause?.namedBindings : statement.exportClause;
      const target = /^(@\/|\.)/.test(statement.moduleSpecifier.text) && locate(statement.moduleSpecifier.text);
      if (!target || !names?.elements) continue;
      for (const e of names.elements) info.imports.set(e.name.text, [target, (e.propertyName ?? e.name).text]);
    }
  }
  return info;
}
function needsOf({ file, node }) {
  const needs = { idempotent: false, ifMatch: false };
  const seen = new Set();
  const follow = (at, name) => {
    if (seen.has(`${at}#${name}`)) return;
    seen.add(`${at}#${name}`);
    const { functions, imports } = serverFile(at);
    if (functions.has(name)) look(at, functions.get(name));
    else if (imports.has(name)) follow(...imports.get(name));
  };
  const look = (at, part) => {
    if (ts.isIdentifier(part)) {
      if (part.text === "idempotent") needs.idempotent = true;
      else if (part.text === "matchVersion") needs.ifMatch = true;
      else follow(at, part.text);
    }
    ts.forEachChild(part, (child) => look(at, child));
  };
  look(file, node);
  return needs;
}
const headerGaps = [];
for (const op of operations) {
  const code = routeCode.has(op.key) ? needsOf(routeCode.get(op.key)) : null;
  // Creating and changing share a function that checks the version only when there is a record to change.
  if (code && op.method === "POST" && !op.path.includes("{")) code.ifMatch = false;
  for (const [flag, header] of [
    ["idempotent", "Idempotency-Key"],
    ["ifMatch", "If-Match"],
  ]) {
    if (code && code[flag] !== op[flag])
      headerGaps.push(`${op.key}: ${header}, contract ${op[flag]}, BFF ${code[flag]}`);
    if (op.dotnetNeeds && op.dotnetNeeds[flag] !== op[flag]) {
      headerGaps.push(`${op.key}: ${header}, contract ${op[flag]}, .NET ${op.dotnetNeeds[flag]}`);
    }
  }
}

// --- Callers in the web app -----------------------------------------------------------------------------------------
const shapes = operations.map((op) => ({
  op,
  pattern: new RegExp(`^${op.path.replace(/\{[^}]+\}/g, "(?:\\{\\}|[^/{}]+)")}$`),
  literal: !op.path.includes("{"),
}));
const comparison = /^(startsWith|endsWith|includes|test|has|set)$/;
const unknownCalls = [];

/** The text of a string or template: {} for a whole part filled in at run time, \u0000 for anything else unknown. */
function textOf(node, known) {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) return known.get(node.expression.text) ?? null;
  if (!ts.isTemplateExpression(node)) return null;
  let text = node.head.text;
  for (const { expression, literal } of node.templateSpans) {
    const name = ts.isCallExpression(expression) ? expression.expression.getText() : expression.getText();
    const whole = text.endsWith("/") && /^($|[/?])/.test(literal.text);
    text += (text === "" && known.get(name)) || (whole ? "{}" : "\u0000");
    text += literal.text;
  }
  return text;
}

/** Addresses a file keeps in a constant or a small function: `const memberPath = (id) => \`/api/v1/members/${id}\``. */
function addresses(source) {
  const known = new Map();
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && node.initializer) {
      const value = ts.isArrowFunction(node.initializer) ? node.initializer.body : node.initializer;
      const text = textOf(value, known);
      if (text?.startsWith("/api/v1")) known.set(node.name.getText(), text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return known;
}

/** The call an address is given to: directly, or through a constant of the same function. */
function callsWith(node, known) {
  // The start of a longer address, which is looked at as a whole.
  if (ts.isTemplateSpan(node.parent)) return [];
  let at = node.parent;
  while (at && !ts.isCallExpression(at) && !ts.isJsxAttribute(at) && !ts.isStatement(at)) {
    if (ts.isVariableDeclaration(at) && at.initializer && !ts.isArrowFunction(at.initializer)) {
      const name = at.name.getText();
      let scope = at;
      while (scope.parent && !ts.isBlock(scope)) scope = scope.parent;
      const calls = [];
      const visit = (inner) => {
        if (ts.isCallExpression(inner) && inner.arguments.some((a) => a.getText() === name)) calls.push(inner);
        ts.forEachChild(inner, visit);
      };
      visit(scope);
      if (calls.length) return calls;
    }
    at = at.parent;
  }
  if (at && ts.isCallExpression(at)) return [at];
  // An address made here and used elsewhere (a link to a file, a screen's first read) is a GET.
  return /^\/api\/v1\//.test(textOf(node, known) ?? "") ? [null] : [];
}

/** The path a string or template names; null when it is not a path. */
function pathOf(node, known) {
  let text = textOf(node, known);
  if (!text?.startsWith("/api/v1/")) return null;
  text = text.replace(/^\/api\/v1/, "");
  const end = text.search(/[?\u0000]/);
  const route = end < 0 ? text : text.slice(0, end);
  return /^\/[a-z]/.test(route) ? { route: route.replace(/\/$/, ""), query: end < 0 ? "" : text.slice(end) } : null;
}

const literalMethods = (node, found = []) => {
  if (ts.isStringLiteralLike(node) && /^(GET|POST|PUT|PATCH|DELETE)$/.test(node.text)) found.push(node.text);
  ts.forEachChild(node, (child) => void literalMethods(child, found));
  return found;
};

for (const dir of ["modules", "shared", "app"]) {
  for (const file of files(path.join(web, dir), /\.tsx?$/, ["demo"])) {
    if (/demo-view|\.d\.ts$/.test(file)) continue;
    const source = parse(file);
    const known = addresses(source);
    const visit = (node) => {
      const found = pathOf(node, known);
      for (const call of found ? callsWith(node, known) : []) {
        const callee = call ? call.expression.getText().split(".").pop() : "read";
        if (!comparison.test(callee)) {
          const matches = shapes.filter((s) => s.pattern.test(found.route));
          const exact = matches.filter((s) => s.literal);
          const hits = exact.length ? exact : matches;
          const api = /^get$|fetch|read|page|save|send|download|load|export/i.test(callee);
          if (hits.length) {
            const said = call ? literalMethods(call) : [];
            const wanted = said.length ? said : api ? ["GET"] : null;
            const place = `${posix(file)}:${lineOf(node)}`;
            for (const { op } of hits) {
              if (wanted && !wanted.includes(op.method)) continue;
              // A path held in a list or constant says nothing about the method: note it, marked with a question mark.
              const text = wanted ? place : `${place}?`;
              if (!op.callers.includes(text)) op.callers.push(text);
            }
          } else if (/fetch/i.test(callee)) unknownCalls.push(`${found.route} (${posix(file)}:${lineOf(node)})`);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
}

// --- Parts of a page read (?include=) --------------------------------------------------------------------------------
{
  const source = parse(path.join(web, "server/api/page-includes.ts"));
  const feeds = new Map();
  const feedOf = (node) => {
    if (ts.isObjectLiteralExpression(node)) {
      const [key, route] = ["key", "path"].map((name) => property(node, name)?.initializer?.text);
      return key && route ? [{ key, path: route }] : [];
    }
    if (ts.isIdentifier(node)) return feeds.get(node.text) ?? [];
    if (ts.isSpreadElement(node)) return feedOf(node.expression);
    if (ts.isArrayLiteralExpression(node)) return node.elements.flatMap(feedOf);
    return [];
  };
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && node.initializer) {
      const list = feedOf(node.initializer);
      if (list.length) feeds.set(node.name.getText(), list);
      if (node.name.getText() === "pageIncludes") {
        for (const page of node.initializer.properties) {
          const main = page.name.text;
          for (const feed of feedOf(property(page.initializer, "feeds").initializer)) {
            byKey.get(`GET ${feed.path}`)?.includedBy.push(`GET ${main}?include=${feed.key}`);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}

// --- Findings -------------------------------------------------------------------------------------------------------
const list = (text) => (text.length ? text.map((t) => `- ${t}`).join("\n") : "- None.");
const outside = {
  "GET /health": "Monitoring",
  "GET /api-client": "Programs with a key",
};
for (const op of operations) {
  op.usage = op.callers.length
    ? "web"
    : op.includedBy.length
      ? "page part"
      : outside[op.key] ||
        (/webhook|punches\/ingest|dispatch|jobs/.test(op.path) ? "Machine to machine" : "") ||
        "none";
}
const missing = {
  "Contract operations no BFF route serves (media is .NET only)": operations
    .filter((op) => !op.bff && op.domain !== "Media")
    .map((op) => op.key),
  "Contract operations no .NET endpoint serves": operations.filter((op) => !op.dotnet).map((op) => op.key),
  "Routes missing from the contract, or declared twice": undocumented,
  "Operations without a permission (session, public and own-account operations need none)": operations
    .filter((op) => !op.permission && !["public", "session", "api-key"].includes(op.access))
    .map((op) => `${op.key} (${op.access})`),
  "Operations with no caller found": operations.filter((op) => op.usage === "none").map((op) => op.key),
  "Idempotency-Key or If-Match differs between the contract and the code": headerGaps,
  "Web calls to an address the contract does not have": unknownCalls,
  "One handler serving several operations": [...handlers]
    .filter(([, keys]) => new Set(keys).size > 1)
    .map(([name, keys]) => `${name}: ${[...new Set(keys)].join(", ")}`),
};

const check = process.argv.includes("--check");
for (const [title, found] of Object.entries(missing)) console.log(`\n${title}: ${found.length}\n${list(found)}`);
if (check) {
  const failing = [
    "Contract operations no BFF",
    "Contract operations no .NET",
    "Routes missing",
    "Web calls to",
    "Idempotency-Key or",
  ];
  const bad = Object.entries(missing).filter(
    ([title, found]) => found.length && failing.some((f) => title.startsWith(f)),
  );
  process.exit(bad.length ? 1 : 0);
}

// --- Output ---------------------------------------------------------------------------------------------------------
const base = (place) => (place ? path.basename(place.replace(/:\d+\??$/, "")) : "none");
const short = (place) => {
  const owner = /src\/modules\/([^/]+)/.exec(place)?.[1];
  const name = base(place).replace(/\.tsx?$/, "");
  return owner ? `${owner}/${name}` : name;
};
const domains = Map.groupBy(operations, (op) => op.domain);
const day = new Date().toISOString().slice(0, 10);
let md = `# API inventory

Generated by \`npm --prefix apps/web run api:inventory\` on ${day}. Do not edit by hand. The same data with line numbers and
error codes is in \`api-inventory.json\`.

${operations.length} operations in ${domains.size} business domains. Every one is reached under \`/api/v1\`.

How to read a row: the operation, what it does (contract \`operationId\`), who serves it (BFF file, .NET module), who calls
it, who may call it (role policy, then permission), and its contract (request → response). **Flags:** I = needs
\`Idempotency-Key\`, M = needs \`If-Match\`, P = paged with a cursor, X = public API. **Used by:** module/file of the web app;
"part of" means it is sent inside another page's read; a file ending in ? holds the address in a list, so the method
was not certain.

## Findings

${Object.entries(missing)
  .map(([title, found]) => `**${title}: ${found.length}**\n\n${list(found)}`)
  .join("\n\n")}

## Domains

| Domain | Operations | BFF files | .NET modules |
|---|---|---|---|
${[...domains]
  .map(([name, ops]) => {
    const set = (value) => [...new Set(ops.map(value).filter(Boolean))].join(", ");
    return `| ${name} | ${ops.length} | ${set((o) => o.bff && base(o.bff))} | ${set((o) => /Forge\.Modules\.(\w+)/.exec(o.dotnet ?? "")?.[1])} |`;
  })
  .join("\n")}
`;
for (const [name, ops] of domains) {
  md += `\n## ${name}\n\n| Operation | Business operation | Served by | Used by | Access | Limit | Flags | Contract |\n|---|---|---|---|---|---|---|---|\n`;
  for (const op of ops) {
    const flags = [op.idempotent && "I", op.ifMatch && "M", op.paged && "P", op.exposure === "public" && "X"];
    const used = [
      ...new Set([
        ...op.callers.map((c) => short(c) + (c.endsWith("?") ? "?" : "")),
        ...op.includedBy.map((page) => `part of ${page.replace("GET ", "")}`),
      ]),
    ];
    const owner = /Forge\.Modules\.(\w+)/.exec(op.dotnet ?? "")?.[1] ?? "none";
    md += `| \`${op.key}\` | ${op.business} | ${op.bff ? base(op.bff) : "none"}; ${owner} | ${used.join(", ") || op.usage} | ${op.access}${op.permission ? `; \`${op.permission}\`` : ""} | ${op.rate} | ${flags.filter(Boolean).join(" ")} | ${op.request ? `${op.request} → ` : ""}${op.response} |\n`;
  }
}
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, "api-inventory.md"), md);
fs.writeFileSync(path.join(outDir, "api-inventory.json"), JSON.stringify(operations, null, 1));
console.log(`\nWrote ${posix(path.join(outDir, "api-inventory.md"))} and .json: ${operations.length} operations.`);
