import { describe, expect, test } from "bun:test";
import { selectMessageEffect } from "../src/effects";
import { buildAppleMapsUrl, buildLocationVcard } from "../src/maps-card";

describe("GP-21..GP-23 Apple effects, voice notes & Apple Maps cards", () => {
  test("GP-21: selects appropriate native Apple Bubble & Screen Effects", () => {
    expect(selectMessageEffect("Here is your one-time secret token").effect).toBe("invisible_ink");
    expect(selectMessageEffect("P0 prod down on edge router").effect).toBe("slam");
    expect(selectMessageEffect("Mission complete — all 65/65 pass").effect).toBe("confetti");
    expect(selectMessageEffect("Quick update", { quietHours: true }).effect).toBe("gentle");
    expect(selectMessageEffect("Normal reply").effect).toBe("none");
  });

  test("GP-23: builds valid Apple Maps universal URL and .loc.vcf card", () => {
    const url = buildAppleMapsUrl({
      name: "La Colombe Fishtown",
      address: "1335 Frankford Ave, Philadelphia, PA",
      lat: 39.9712,
      lng: -75.1342,
    });
    expect(url).toContain("https://maps.apple.com/?");
    expect(url).toContain("ll=39.971200%2C-75.134200");
    expect(url).toContain("q=La+Colombe+Fishtown");

    const vcf = buildLocationVcard({ name: "La Colombe Fishtown", address: "1335 Frankford Ave" });
    expect(vcf).toContain("BEGIN:VCARD");
    expect(vcf).toContain("item1.X-ABLabel:map url");
    expect(vcf).toContain("END:VCARD");
  });
});
