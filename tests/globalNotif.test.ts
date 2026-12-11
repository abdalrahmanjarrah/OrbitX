import { describe, it, expect } from "vitest";
import { TABLE_COLLECTIONS } from "../src/lib/relationalRegistry";

const bridge = TABLE_COLLECTIONS.global_notifications;

describe("global_notifications converter", () => {
  it("stores announcement `text` into the content column (not dropped)", () => {
    const row = bridge.docToRow({ id: "n1", text: "إعلان مهم", timestamp: 123 });
    expect(row.content).toBe("إعلان مهم");
  });

  it("exposes stored content back as `text` for dropdown/admin readers", () => {
    const doc = bridge.rowToDoc({ id: "n1", title: null, content: "إعلان مهم", timestamp: 123 });
    expect(doc.text).toBe("إعلان مهم");
    expect(doc.content).toBe("إعلان مهم");
  });

  it("round-trips text -> row -> doc", () => {
    const row = bridge.docToRow({ id: "n2", text: "مرحبا بالجميع", timestamp: 456 });
    const doc = bridge.rowToDoc(row);
    expect(doc.text).toBe("مرحبا بالجميع");
    expect(doc.timestamp).toBe(456);
  });
});
