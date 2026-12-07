import { describe, expect, it } from "vitest";
import { splitList, splitTags } from "../../src/modules/excel/import.js";

describe("service import list cells", () => {
  it("splits tags on commas as well as semicolons and pipes", () => {
    expect(splitTags("ai, agents, governance, engineering")).toEqual(["ai", "agents", "governance", "engineering"]);
    expect(splitTags("data; analytics | insights")).toEqual(["data", "analytics", "insights"]);
  });

  it("drops empty pieces and tolerates a missing cell", () => {
    expect(splitTags("a,, b ,")).toEqual(["a", "b"]);
    expect(splitTags(undefined)).toEqual([]);
    expect(splitTags("")).toEqual([]);
  });

  it("keeps commas inside value propositions, which are sentences", () => {
    expect(splitList("One identity, boundary and audit model; works across many agents")).toEqual([
      "One identity, boundary and audit model",
      "works across many agents",
    ]);
  });

  it("produces tags that fit the 50-character limit when the cell is a comma list", () => {
    const tags = splitTags("software development, custom software, web applications");
    expect(tags.every((t) => t.length <= 50)).toBe(true);
    expect(tags).toHaveLength(3);
  });
});
