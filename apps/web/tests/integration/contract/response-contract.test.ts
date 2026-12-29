import { describe, expect, it } from "vitest";
import { responseFaults, type Contract, type Schema } from "../../support/response-contract";

// The same cases as ResponseContractTests.cs, so the two checkers agree.
const document = (schema: Schema): Contract => ({
  paths: {
    "/api/v1/things": {
      get: {
        responses: {
          "200": { content: { "application/json": { schema } } },
          "404": { $ref: "#/components/responses/NotFound" },
        },
      },
    },
  },
  components: {
    responses: {
      NotFound: { content: { "application/problem+json": { schema: { $ref: "#/components/schemas/Item" } } } },
    },
    schemas: {
      Item: { type: "object", required: ["id"], properties: { id: { type: "string" }, note: { type: "string" } } },
    },
  },
});
const check = (schema: Schema, body: unknown, status = 200, contentType = "application/json; charset=utf-8") =>
  responseFaults("GET", "/api/v1/things", status, contentType, body, document(schema));

describe("response contract checker", () => {
  const page: Schema = {
    type: "object",
    required: ["items"],
    properties: {
      items: { type: "array", items: { $ref: "#/components/schemas/Item" } },
      best: { oneOf: [{ type: "null" }, { $ref: "#/components/schemas/Item" }] },
      total: { type: ["integer", "string"], format: "int64" },
      count: { type: "integer", format: "int32" },
    },
  };

  it("accepts an answer that matches", () => {
    expect(check(page, { items: [{ id: "a", note: "b" }], best: null, total: "5", count: 1 })).toEqual([]);
    expect(check(page, { items: [], best: { id: "a" }, total: 5 })).toEqual([]);
  });

  it.each([
    ["a missing field", {}, "$.items: missing"],
    ["a nested missing field", { items: [{}] }, "$.items[0].id: missing"],
    ["a nested wrong type", { items: [{ id: 1 }] }, "$.items[0].id: integer, the contract says string"],
    ["null where it is not allowed", { items: null }, "$.items: null, the contract says array"],
    ["an undocumented field", { items: [{ id: "a", phone: "1" }] }, "$.items[0].phone: not in the contract"],
    ["a wrong optional record", { items: [], best: {} }, "$.best.id: missing"],
    ["a fraction", { items: [], count: 1.5 }, "$.count: number, the contract says integer"],
    ["a number past its format", { items: [], count: 2 ** 31 }, "$.count: too large for int32"],
  ])("reports %s", (_name, body, fault) => {
    expect(check(page, body)).toEqual([fault]);
  });

  it("reports a status the contract does not list", () => {
    expect(check(page, {}, 201)).toEqual(["status 201 is not in the contract"]);
    expect(check(page, {}, 409)).toEqual(["status 409 is not in the contract"]);
  });

  it("compares a shared error answer", () => {
    const type = "application/problem+json";
    expect(check(page, { id: "a" }, 404, type)).toEqual([]);
    expect(check(page, {}, 404, type)).toEqual(["$.id: missing"]);
    expect(check(page, { id: "a" }, 404)).toEqual(["content type application/json is not in the contract"]);
  });

  it("reports a content type the contract does not list", () => {
    expect(check(page, null, 200, "text/csv")).toEqual(["content type text/csv is not in the contract"]);
  });

  it("refuses a schema keyword it does not know", () => {
    expect(() => check({ anyOf: [] } as Schema, {})).toThrow("anyOf");
  });
});
