// Compares a real API answer with packages/api-contract/openapi.json: status, field names, types, null and nesting.
// The .NET twin is apps/api/tests/Integration/Forge.IntegrationTests/Api/Contract/ResponseContract.cs; keep the rules
// the same. It knows the schema keywords the contract uses and refuses any other, so none is skipped in silence.
import { readFileSync } from "node:fs";

export interface Schema {
  $ref?: string;
  type?: string | string[];
  required?: string[];
  properties?: Record<string, Schema>;
  additionalProperties?: boolean | Schema;
  items?: Schema;
  oneOf?: Schema[];
  enum?: unknown[];
  pattern?: string;
  minimum?: number;
  maxLength?: number;
  maxItems?: number;
  format?: string;
}

interface Answer {
  $ref?: string;
  content?: Record<string, { schema?: Schema }>;
}

interface Operation {
  responses: Record<string, Answer>;
}

export interface Contract {
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, Schema>; responses?: Record<string, Answer> };
}

const checked = new Set(
  "$ref type required properties additionalProperties items oneOf enum pattern minimum maxLength maxItems format".split(
    " ",
  ),
);
const notes = new Set(["description", "default"]);

let shared: Contract | undefined;
const contract = () =>
  (shared ??= JSON.parse(
    readFileSync(new URL("../../../../packages/api-contract/openapi.json", import.meta.url), "utf8"),
  ) as Contract);

/**
 * What is wrong with an answer, one line per fault; empty when it matches. `path` is the contract's own
 * ("/api/v1/members/{id}"). Errors are compared too; answers without a described body (downloads) are not.
 */
export function responseFaults(
  method: string,
  path: string,
  status: number,
  contentType: string | null,
  body: unknown,
  document: Contract = contract(),
): string[] {
  const operation = document.paths[path]?.[method.toLowerCase()];
  if (!operation) return [];
  const listed = operation.responses[String(status)];
  if (!listed) return [`status ${status} is not in the contract`];
  const response = listed.$ref ? document.components.responses?.[listed.$ref.split("/").pop() ?? ""] : listed;
  if (!response) throw new Error(`${listed.$ref} is not in the contract.`);
  if (!response.content) return [];
  const mediaType = contentType?.split(";")[0]?.trim() || "none";
  const media = response.content[mediaType];
  if (!media) return [`content type ${mediaType} is not in the contract`];
  return mediaType.endsWith("json") && media.schema ? faults(document, media.schema, body, "$") : [];
}

function typeOf(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number";
  return typeof value;
}

function faults(document: Contract, schema: Schema, value: unknown, at: string): string[] {
  const unknown = Object.keys(schema).filter((keyword) => !checked.has(keyword) && !notes.has(keyword));
  if (unknown.length) throw new Error(`Teach response-contract.ts the schema keyword ${unknown.join(", ")} (${at}).`);

  const found: string[] = [];
  if (schema.$ref) {
    const target = document.components.schemas[schema.$ref.split("/").pop() ?? ""];
    if (!target) throw new Error(`${schema.$ref} is not in the contract (${at}).`);
    found.push(...faults(document, target, value, at));
  }
  if (schema.oneOf) {
    const branches = schema.oneOf.map((branch) => ({ branch, found: faults(document, branch, value, at) }));
    if (branches.filter((entry) => entry.found.length === 0).length !== 1) {
      // For "null or a record", say what is wrong with the record.
      const records = branches.filter((entry) => entry.branch.type !== "null");
      found.push(
        ...(records.length === 1 && records[0]?.found.length
          ? records[0].found
          : [`${at}: ${typeOf(value)} does not match exactly one of its shapes`]),
      );
    }
  }

  const type = typeOf(value);
  if (schema.type) {
    const allowed = [schema.type].flat();
    if (!allowed.includes(type) && !(type === "integer" && allowed.includes("number"))) {
      return [...found, `${at}: ${type}, the contract says ${allowed.join(" or ")}`];
    }
  }
  if (schema.enum && !schema.enum.includes(value)) found.push(`${at}: not one of the listed values`);
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) found.push(`${at}: below ${schema.minimum}`);
    const limit = schema.format === "int32" ? 2 ** 31 : schema.format === "int16" ? 2 ** 15 : Infinity;
    if (value >= limit || value < -limit) found.push(`${at}: too large for ${schema.format}`);
  }
  if (typeof value === "string") {
    if (schema.pattern && !new RegExp(schema.pattern, "u").test(value)) found.push(`${at}: does not match its pattern`);
    if (schema.maxLength !== undefined && [...value].length > schema.maxLength) found.push(`${at}: too long`);
  }
  if (Array.isArray(value)) {
    if (schema.maxItems !== undefined && value.length > schema.maxItems) found.push(`${at}: too many items`);
    const { items } = schema;
    if (items) value.forEach((item, index) => found.push(...faults(document, items, item, `${at}[${index}]`)));
  } else if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const name of schema.required ?? []) {
      if (!Object.hasOwn(record, name)) found.push(`${at}.${name}: missing`);
    }
    for (const [name, entry] of Object.entries(record)) {
      const property =
        schema.properties && Object.hasOwn(schema.properties, name) ? schema.properties[name] : undefined;
      const others = schema.additionalProperties;
      if (property) found.push(...faults(document, property, entry, `${at}.${name}`));
      else if (typeof others === "object") found.push(...faults(document, others, entry, `${at}.${name}`));
      // A field nobody wrote down is drift too: it may be one a role should not see.
      else if (others === false || (others === undefined && schema.properties)) {
        found.push(`${at}.${name}: not in the contract`);
      }
    }
  }
  return found;
}
