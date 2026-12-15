import { describe, expect, test } from "bun:test";
import { buildVCard } from "../src/vcard";
import { createPhonebook, exportPhonebookVCardBundle, routeGroupMessageToContacts } from "../src/phonebook";

describe("blue Apple Contact Card (.vcf) & AI Phonebook", () => {
  test("builds a valid vCard 3.0 with email handle and folded base64 JPEG photo", () => {
    const fakePhoto = "A".repeat(160);
    const vcf = buildVCard({
      name: "Blue",
      handle: "jordan@coey.dev",
      org: "acoyfellow/blue",
      note: "Your AI Contact",
      photoBase64: fakePhoto,
      photoType: "JPEG",
    });
    expect(vcf).toContain("BEGIN:VCARD\r\nVERSION:3.0");
    expect(vcf).toContain("FN:Blue");
    expect(vcf).toContain("EMAIL;TYPE=INTERNET,PREF:jordan@coey.dev");
    expect(vcf).toContain("PHOTO;ENCODING=b;TYPE=JPEG:");
    expect(vcf).toContain("\r\n "); // folded base64 line
    expect(vcf).toContain("END:VCARD");
  });

  test("uses TEL field for phone handles", () => {
    const vcf = buildVCard({ name: "Ops", handle: "+15551234567" });
    expect(vcf).toContain("TEL;TYPE=CELL,VOICE,PREF:+15551234567");
  });

  test("creates a multi-agent phonebook, routes @mentions and @all, and bundles vCards", () => {
    const book = createPhonebook([
      { id: "blue", name: "Blue", role: "Personal Operator", handle: "blue@example.com" },
      { id: "scout", name: "Scout", role: "Researcher", handle: "scout@example.com" },
      { id: "ops", name: "Ops", role: "Deployments", handle: "ops@example.com" },
    ]);
    expect(routeGroupMessageToContacts("hey everyone", book)).toHaveLength(0);
    expect(routeGroupMessageToContacts("@scout check HN and @ops deploy", book).map((c) => c.id)).toEqual(["scout", "ops"]);
    expect(routeGroupMessageToContacts("@all standup", book)).toHaveLength(3);

    const bundle = exportPhonebookVCardBundle(book);
    expect(bundle.match(/BEGIN:VCARD/g)?.length).toBe(3);
  });
});
