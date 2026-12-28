import type { Context } from "./context";
import { invalid, Problem } from "../domain/problem";

export type Data = Record<string, unknown>;

export function object(value: unknown): Data {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid("Expected a JSON object.");
  return value as Data;
}

export async function readBoundedText(request: Pick<Request, "headers" | "body">, maxBytes = 262_144): Promise<string> {
  if (Number(request.headers.get("content-length")) > maxBytes) {
    throw new Problem(413, "payload-too-large", `Request exceeds ${Math.floor(maxBytes / 1024)} KB limit.`);
  }
  const reader = request.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let payload = "";
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel();
        throw new Problem(413, "payload-too-large", `Request exceeds ${Math.floor(maxBytes / 1024)} KB limit.`);
      }
      payload += decoder.decode(value, { stream: true });
    }
    return payload + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

function checkJsonComplexity(root: unknown, maxDepth = 16, maxNodes = 2500): void {
  let nodes = 0;
  const stack: Array<{ value: unknown; depth: number }> = [{ value: root, depth: 0 }];
  while (stack.length > 0) {
    const current = stack.pop()!;
    nodes += 1;
    if (nodes > maxNodes || current.depth > maxDepth) {
      invalid("JSON payload exceeds permitted nesting depth or node count.");
    }
    const val = current.value;
    if (Array.isArray(val)) {
      for (const item of val) stack.push({ value: item, depth: current.depth + 1 });
    } else if (val && typeof val === "object") {
      for (const key of Object.keys(val)) {
        stack.push({ value: (val as Record<string, unknown>)[key], depth: current.depth + 1 });
      }
    }
  }
}

const bodyRequired = "A JSON body is required.";

/** For operations whose body is optional: an absent body is {}, but an invalid one is still refused. */
export async function jsonOrEmpty(context: Context): Promise<Data> {
  try {
    return await json(context);
  } catch (error) {
    if (error instanceof Problem && error.message === bodyRequired) return {};
    throw error;
  }
}

export async function json(context: Context, maxBytes = 262_144): Promise<Data> {
  const mediaType = (context.request.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  const unsupported = () =>
    new Problem(415, "unsupported-media-type", "Request Content-Type must be application/json.");
  if (mediaType && mediaType !== "application/json") throw unsupported();
  if (!context.request.body) invalid(bodyRequired);
  let raw: string;
  try {
    raw = await readBoundedText(context.request, maxBytes);
  } catch (error) {
    if (error instanceof Problem) throw error;
    throw new Problem(400, "validation-error", "Malformed JSON body.");
  }
  if (!raw.trim()) invalid(bodyRequired);
  // An empty body keeps its own message above; a body that does not say what it is, is refused.
  if (!mediaType) throw unsupported();
  try {
    const parsed = JSON.parse(raw, (key, value: unknown) => {
      if (["__proto__", "prototype", "constructor"].includes(key) || key.includes("\0")) {
        throw new Error("Disallowed key");
      }
      if (typeof value === "string" && value.includes("\0")) {
        throw new Error("Null byte in payload");
      }
      return value;
    });
    checkJsonComplexity(parsed);
    return object(parsed);
  } catch (error) {
    if (error instanceof Problem) throw error;
    throw new Problem(400, "validation-error", "Malformed JSON body.");
  }
}

export function identifier(value: unknown, field: string, max = 64): string {
  const raw = string(value, field, max);
  if (!/^[a-zA-Z0-9_-]{2,64}$/.test(raw)) {
    invalid(`Invalid ${field} identifier format.`);
  }
  return raw;
}

export function string(value: unknown, field: string, limit = 200): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > limit || value.includes("\0")) {
    invalid(`${field} is required and must be at most ${limit} characters.`);
  }
  return value.trim();
}

export function optional(value: unknown, field: string, limit = 200): string | null {
  return value == null || value === "" ? null : string(value, field, limit);
}

export function integer(value: unknown, field: string, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
    invalid(`${field} must be a whole number between ${min} and ${max}.`);
  }
  return value;
}

export function choice<const T extends readonly string[]>(value: unknown, field: string, values: T): T[number] {
  if (typeof value !== "string" || !values.includes(value)) invalid(`Invalid ${field}.`);
  return value as T[number];
}

export function day(value: unknown, field: string): string {
  const date = string(value, field, 10);
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(+parsed) || parsed.toISOString().slice(0, 10) !== date) {
    invalid(`Invalid ${field}. Use YYYY-MM-DD.`);
  }
  return date;
}

export function instant(value: unknown, field: string): string {
  const raw = string(value, field, 45);
  const date = new Date(raw);
  if (!/T.*(?:Z|[+-]\d\d:\d\d)$/i.test(raw) || !Number.isFinite(+date)) invalid(`Invalid ${field}.`);
  return date.toISOString();
}

export function queryKeys(context: Context, keys: string[]): void {
  for (const key of context.query.keys()) {
    if (!keys.includes(key)) throw new Problem(400, "validation-error", `Unknown query parameter: ${key}`);
  }
}

export function limit(context: Context, fallback = 25, max = 100): number {
  const hardMax = Math.max(1, max);
  const input = context.query.get("limit");
  if (input == null || !input.trim()) return Math.min(fallback, hardMax);
  if (!/^\d{1,3}$/.test(input) || +input < 1 || +input > hardMax) {
    throw new Problem(400, "validation-error", `limit must be between 1 and ${hardMax}.`);
  }
  return +input;
}

export function jsonObjectString(raw: unknown, field: string): string {
  if (typeof raw !== "string" || !raw || Buffer.byteLength(raw) > 32768) invalid(`${field} must be JSON under 32 KB.`);
  try {
    object(
      JSON.parse(raw, (key, value: unknown) => {
        if (
          ["__proto__", "prototype", "constructor"].includes(key) ||
          key.includes("\0") ||
          (typeof value === "string" && value.includes("\0"))
        )
          throw new Error();
        return value;
      }),
    );
  } catch {
    invalid(`${field} must be a valid JSON object.`);
  }
  return raw;
}
