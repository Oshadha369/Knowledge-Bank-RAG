import { describe, expect, it } from "vitest";
import "./handlers";
import { registeredRoutes } from "./http";
import { assertMatchesContract, contract } from "./test-utils";

const METHODS = ["get", "post", "put", "patch", "delete"];

describe("the mock API and the contract", () => {
  it("serves every endpoint the contract describes", () => {
    const served = new Set(registeredRoutes.map((r) => `${r.method} ${r.path}`));
    const missing: string[] = [];
    for (const [path, item] of Object.entries(contract.paths)) {
      for (const method of Object.keys(item).filter((key) => METHODS.includes(key))) {
        const mswPath = `/api/v1${path.replace(/\{(\w+)\}/g, ":$1")}`;
        if (!served.has(`${method} ${mswPath}`)) missing.push(`${method.toUpperCase()} ${path}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("only serves endpoints that exist in the contract, plus the two mock-storage helpers", () => {
    const documented = new Set<string>();
    for (const [path, item] of Object.entries(contract.paths)) {
      for (const method of Object.keys(item).filter((key) => METHODS.includes(key))) {
        documented.add(`${method} /api/v1${path.replace(/\{(\w+)\}/g, ":$1")}`);
      }
    }
    const extra = registeredRoutes
      .map((r) => `${r.method} ${r.path}`)
      .filter((key) => !documented.has(key) && !key.includes("/mock-storage/"));
    expect(extra).toEqual([]);
  });

  it("makes the response checker reject a body that breaks the contract", () => {
    expect(() =>
      assertMatchesContract("/shelves/{shelf_id}", "patch", 200, { id: "not-a-uuid" }),
    ).toThrow(/does not match the contract/);
  });

  it("makes the response checker reject a status the contract does not document", () => {
    expect(() => assertMatchesContract("/shelves", "get", 418, {})).toThrow(
      /does not document status 418/,
    );
  });
});
