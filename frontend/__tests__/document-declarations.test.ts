import { declarationHtml, fillNames } from "@/lib/document-branding";

describe("declarations on printed documents", () => {
  it("fills every name in the text", () => {
    expect(fillNames("{studentName} joins. Parent of {StudentName}: {staffName}", { studentName: "Asha Rao", staffName: "K. Devi" }))
      .toBe("Asha Rao joins. Parent of Asha Rao: K. Devi");
  });

  it("never prints the placeholder itself", () => {
    expect(fillNames("I, parent of {studentName}", { studentName: " " })).toBe("I, parent of the student");
  });

  it("prints a name with special characters safely, and nothing when the box is empty", () => {
    const html = declarationHtml({ declarations: { fee_receipt: "Paid for {studentName}" } }, "fee_receipt", { studentName: "A <b> $& Co" });
    expect(html).toContain("Paid for A &#60;b&#62; $&#38; Co");
    expect(declarationHtml({ declarations: {} }, "fee_receipt")).toBe("");
  });
});
