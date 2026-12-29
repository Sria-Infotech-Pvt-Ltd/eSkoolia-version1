import { ageOutsideClass } from "@/lib/class-age";

const TODAY = new Date("2026-12-29T00:00:00");

describe("age for a class", () => {
  it("accepts a child who fitted when the year began, though older now", () => {
    expect(ageOutsideClass("2016-11-05", "Grade 4", "2026-06-01", TODAY)).toBe("");
  });
  it("names the expected age when the child fits at neither date", () => {
    expect(ageOutsideClass("2018-03-14", "Grade 2", "2026-06-01", TODAY)).toBe("6-8");
  });
  it("knows the classes before Grade 1 by name", () => {
    expect(ageOutsideClass("1990-06-01", "LKG", "2026-06-01", TODAY)).toBe("3-6");
    expect(ageOutsideClass("1990-06-01", "UKG", "2026-06-01", TODAY)).toBe("4-7");
    expect(ageOutsideClass("2022-06-01", "Nursery", "2026-06-01", TODAY)).toBe("");
    expect(ageOutsideClass("2022-06-01", "PP1", "2026-06-01", TODAY)).toBe("");
  });
  it("leaves classes it does not know alone", () => {
    expect(ageOutsideClass("2018-03-14", "Special Batch", "2026-06-01", TODAY)).toBe("");
  });
});
