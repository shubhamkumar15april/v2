import { parse } from "npm:csv-parse@6.1.0/sync";
import { Client } from "npm:pg@8.23.1";
import {
  getCountries,
  getCountryCallingCode,
  parsePhoneNumberFromString,
  type CountryCode,
} from "npm:libphonenumber-js@1.13.18/max";

const maxCsvBytes = 5 * 1024 * 1024;
const text = new TextEncoder();
const problem = (detail: string) =>
  Response.json(
    {
      type: "https://forge.invalid/problems/validation-error",
      status: 422,
      title: "Invalid CSV",
      detail,
    },
    { status: 422, headers: { "Cache-Control": "no-store", "Content-Type": "application/problem+json" } },
  );

function hex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function authorize(request: Request, branch: string, actor: string): Promise<boolean> {
  const now = request.headers.get("X-Forge-Time") ?? "";
  const signature = request.headers.get("X-Forge-Signature") ?? "";
  const secret = Deno.env.get("FORGE_IMPORT_SECRET");
  if (
    !secret ||
    !/^br_[a-f0-9]{32}$/.test(branch) ||
    !/^usr_[a-f0-9]{32}$/.test(actor) ||
    !/^\d{13}$/.test(now) ||
    Math.abs(Date.now() - Number(now)) > 60_000 ||
    !/^[a-f0-9]{64}$/.test(signature)
  )
    return false;
  const key = await crypto.subtle.importKey("raw", text.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "verify",
  ]);
  const signed = Uint8Array.from(signature.match(/../g) ?? [], (value) => parseInt(value, 16));
  return crypto.subtle.verify("HMAC", key, signed, text.encode(`${branch}:${actor}:${now}`));
}

async function csvBytes(request: Request): Promise<ArrayBuffer> {
  const contentType = request.headers.get("content-type") ?? "";
  const isForm = contentType.startsWith("multipart/form-data;");
  const limit = isForm ? maxCsvBytes + 65536 : maxCsvBytes;
  const reader = request.body?.getReader();
  if (!reader || Number(request.headers.get("content-length")) > limit)
    throw new Error("CSV file must be between 1 byte and 5 MiB.");
  const bytes = new Uint8Array(limit);
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (length + value.byteLength > limit) {
        await reader.cancel();
        throw new Error("CSV file exceeds the 5 MiB limit.");
      }
      bytes.set(value, length);
      length += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  if (!isForm) return bytes.buffer.slice(0, length);
  let form: FormData;
  try {
    form = await new Response(bytes.subarray(0, length), { headers: { "Content-Type": contentType } }).formData();
  } catch {
    throw new Error("Malformed multipart CSV upload.");
  }
  const file = [...form.values()].find((value) => value instanceof File);
  if (!(file instanceof File) || !file.size || file.size > maxCsvBytes)
    throw new Error("CSV file must be between 1 byte and 5 MiB.");
  return file.arrayBuffer();
}

function region(code: string): CountryCode {
  const dial = code.replace(/^\+/, "");
  if (dial === "1") return "US";
  if (dial === "44") return "GB";
  if (dial === "7") return "RU";
  if (dial === "61") return "AU";
  return getCountries().find((country) => getCountryCallingCode(country) === dial) ?? "IN";
}

function parsedRows(data: ArrayBuffer, country: string) {
  let records: string[][];
  try {
    records = parse(new TextDecoder("utf-8", { fatal: true }).decode(data), {
      bom: true,
      trim: true,
      skip_empty_lines: true,
      relax_column_count: true,
    });
  } catch {
    throw new Error("Malformed CSV content.");
  }
  const header = records.shift()?.map((name) => name.trim().toLowerCase());
  if (!header?.includes("first_name") || !header.includes("last_name")) {
    throw new Error("CSV requires first_name and last_name columns.");
  }
  const index = Object.fromEntries(header.map((name, position) => [name, position]));
  const defaultCountry = region(country);
  return records.map((record, position) => {
    const get = (name: string) => record[index[name]]?.trim() || null;
    const firstName = get("first_name");
    const lastName = get("last_name");
    const rawPhone = get("phone");
    const email = get("email");
    const notes = get("notes");
    const legacyReference = get("legacy_reference");
    const issues: string[] = [];
    let phone: string | null = null;
    if (!firstName || !lastName || firstName.length > 120 || lastName.length > 120)
      issues.push("Provide first_name and last_name up to 120 characters each.");
    if (rawPhone) {
      const parsed =
        rawPhone.length <= 80 ? parsePhoneNumberFromString(rawPhone, { defaultCountry, extract: false }) : undefined;
      if (!parsed?.isValid()) issues.push("Invalid phone.");
      else phone = parsed.number;
    } else issues.push("Provide a mobile number.");
    if (!email) issues.push("Provide an email.");
    else if (email.length > 320 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) issues.push("Invalid email.");
    if (notes && notes.length > 2000) issues.push("Notes exceed 2000 characters.");
    if (legacyReference && legacyReference.length > 120) issues.push("legacy_reference exceeds 120 characters.");
    if ([firstName, lastName, email, notes, legacyReference].some((value) => value?.includes("\0"))) {
      return { rowNumber: position + 2, reason: "Unsupported null character." };
    }
    return {
      rowNumber: position + 2,
      firstName,
      lastName,
      phone,
      email,
      notes,
      legacyReference,
      reason: issues.join(" "),
    };
  });
}

Deno.serve({ port: Number(Deno.env.get("PORT") ?? "8000") }, async (request) => {
  const branch = request.headers.get("X-Forge-Branch") ?? "";
  const actor = request.headers.get("X-Forge-Actor") ?? "";
  if (request.method !== "POST" || !(await authorize(request, branch, actor)))
    return new Response(null, { status: 403 });
  let data: ArrayBuffer;
  try {
    data = await csvBytes(request);
    if (!data.byteLength || data.byteLength > maxCsvBytes) return problem("CSV file must be between 1 byte and 5 MiB.");
  } catch (error) {
    return problem(error instanceof Error ? error.message : "Invalid CSV upload.");
  }
  const connectionString = Deno.env.get("FORGE_IMPORT_DATABASE_URL");
  if (!connectionString) return new Response(null, { status: 503 });
  const pg = new Client({ connectionString, connectionTimeoutMillis: 5000 });
  try {
    await pg.connect();
    const allowed = await pg.query("SELECT forge.import_country_code($1,$2) AS country", [branch, actor]);
    const country = allowed.rows[0]?.country;
    if (!country) return new Response(null, { status: 403 });
    let rows;
    try {
      rows = parsedRows(data, country);
    } catch (error) {
      return problem(error instanceof Error ? error.message : "Malformed CSV content.");
    }
    const fileHash = hex(await crypto.subtle.digest("SHA-256", data));
    const result = await pg.query("SELECT forge.create_import_preview($1,$2,$3,$4::jsonb)::text AS response", [
      branch,
      actor,
      fileHash,
      JSON.stringify(rows),
    ]);
    return new Response(result.rows[0]?.response, {
      headers: { "Cache-Control": "no-store", "Content-Type": "application/json" },
    });
  } catch (error) {
    // Codes only (SQLSTATE / network errno): never the CSV data, connection string or credentials.
    const code = (error as { code?: unknown } | null)?.code;
    console.error("forge-csv-preview: database step failed", {
      code: typeof code === "string" ? code : "unknown",
      name: error instanceof Error ? error.name : "unknown",
    });
    return new Response(null, { status: 503 });
  } finally {
    await pg.end().catch(() => {});
  }
});
