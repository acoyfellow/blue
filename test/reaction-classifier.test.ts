import { describe, expect, test } from "bun:test";
import { classifyReaction } from "../src/reaction-classifier";

describe("blue fast reaction classifier", () => {
  test("picks love for praise, gratitude, and excitement", () => {
    expect(classifyReaction("Niceeeeee!!!")).toBe("love");
    expect(classifyReaction("I see read!!!! Good work!!!")).toBe("love");
    expect(classifyReaction("That's amazing!")).toBe("love");
  });

  test("picks laugh for humor", () => {
    expect(classifyReaction("hahaha no way")).toBe("laugh");
    expect(classifyReaction("lol that worked")).toBe("laugh");
  });

  test("picks dislike for bugs and errors", () => {
    expect(classifyReaction("Bug. No image.")).toBe("dislike");
    expect(classifyReaction("No attachments coming through")).toBe("dislike");
    expect(classifyReaction("Oh wtf it's broken")).toBe("dislike");
  });

  test("picks question for questions", () => {
    expect(classifyReaction("Blue doesn't need my ax right?")).toBe("question");
    expect(classifyReaction("How about threaded replies")).toBe("question");
  });

  test("picks emphasis for challenges and urgent prompts", () => {
    expect(classifyReaction("Prove it.")).toBe("emphasis");
    expect(classifyReaction("Ship it asap")).toBe("emphasis");
  });

  test("defaults to like for ordinary confirmations and commands", () => {
    expect(classifyReaction("Yes")).toBe("like");
    expect(classifyReaction("Build the switchboard next")).toBe("like");
  });
});
