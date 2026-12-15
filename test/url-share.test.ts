import { describe, expect, test } from "bun:test";
import { extractSharedUrl } from "../src/url-share";

describe("blue iOS Share Sheet URL extractor", () => {
  test("extracts bare shared URL", () => {
    expect(extractSharedUrl("https://github.com/acoyfellow/blue")).toEqual({
      url: "https://github.com/acoyfellow/blue",
      note: "",
    });
  });

  test("extracts URL with trailing punctuation and accompanying note", () => {
    expect(extractSharedUrl("Check this out https://news.ycombinator.com/item?id=123.")).toEqual({
      url: "https://news.ycombinator.com/item?id=123",
      note: "Check this out",
    });
  });

  test("returns null when no URL is present", () => {
    expect(extractSharedUrl("just a normal text")).toBeNull();
  });
});
