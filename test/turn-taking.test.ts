import { describe, expect, test } from "bun:test";
import { computeEndpointDelayMs } from "../src/turn-taking";

describe("blue semantic turn-taking", () => {
  test("fires fast (350ms) on finished questions and statements", () => {
    expect(computeEndpointDelayMs("What is the weather today?")).toBe(350);
    expect(computeEndpointDelayMs("Hang up the call.")).toBe(350);
  });

  test("extends to 1600ms when pausing on continuation or filler words", () => {
    expect(computeEndpointDelayMs("So I want to deploy it and")).toBe(1600);
    expect(computeEndpointDelayMs("Let me think um")).toBe(1600);
    expect(computeEndpointDelayMs("Check the status because")).toBe(1600);
  });

  test("defaults to 700ms for neutral or empty interim text", () => {
    expect(computeEndpointDelayMs("")).toBe(700);
    expect(computeEndpointDelayMs("check the deploy status")).toBe(700);
  });
});
