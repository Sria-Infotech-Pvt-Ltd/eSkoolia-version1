import { withClearedFields } from "@/lib/student-cleared-fields";

describe("saving an edited student", () => {
  it("sends emptied optional boxes as empty, and keeps the rest", () => {
    const sent = withClearedFields({ pen: undefined, height_cm: undefined, allergies: undefined, email: "a@b.co", roll_no: undefined }) as Record<string, unknown>;
    expect(sent.pen).toBe("");
    expect(sent.height_cm).toBeNull();
    expect(sent.allergies).toEqual([]);
    expect(sent.email).toBe("a@b.co");
    expect(sent).not.toHaveProperty("roll_no");
  });
});
