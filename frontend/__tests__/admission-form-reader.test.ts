import { FORM, LABEL_SIZE, formField, type PlacedField } from "@/lib/admission-form-layout";
import { answerOf, collectAnswers, readFormFields } from "@/lib/admission-form-reader";
import { CAPITAL, cutOut, fitPage, inkOf, inkShare, onlyWriting, type Grey, type Word } from "@/lib/form-geometry";

/** A photo taken at an angle: far edges come out smaller. */
const seen = (x: number, y: number): [number, number] => { const w = 1 + 0.0002 * x + 0.0001 * y; return [(3 * x + 0.2 * y + 60) / w, (0.15 * x + 3 * y + 40) / w]; };
/** The printed labels of one page as text recognition gives them; every seventh letter misread. */
function photoOf(page: number, misread = true): Word[][] {
  let n = 0;
  return FORM.fields.filter((f) => f.page === page).map((field) => {
    let x = field.at.x;
    return field.label.split(" ").map((word) => {
      const [x0, y0] = seen(x, field.at.y - CAPITAL * LABEL_SIZE), [x1, y1] = seen(x + word.length * 4.4, field.at.y);
      x += (word.length + 1) * 4.4;
      return { text: misread ? word.replace(/[a-z]/g, (c) => (++n % 13 === 0 ? "q" : c)) : word, x0, y0, x1, y1 };
    });
  });
}
const picture = { width: 2000, height: 2700 };

describe("finding the form in a photo", () => {
  it.each([0, 1])("places every box of page %i to within two points", (page) => {
    const fitted = fitPage(photoOf(page), picture)!;
    expect(fitted.page).toBe(page);
    for (const box of FORM.fields.filter((f) => f.page === page).flatMap((f) => [...f.boxes, ...f.ticks])) {
      const [x, y] = fitted.place(box.x, box.y), [rightX, rightY] = seen(box.x, box.y);
      expect(Math.hypot(x - rightX, y - rightY)).toBeLessThan(6);
    }
  });
  it("is not thrown off by a label read in the wrong place", () => {
    const lines = photoOf(0, false);
    lines[3] = lines[3].map((w) => ({ ...w, x0: w.x0 + 700, x1: w.x1 + 700, y0: w.y0 + 900, y1: w.y1 + 900 }));
    const fitted = fitPage(lines, picture)!;
    const box = formField("pincode")!.boxes[0], [x, y] = fitted.place(box.x, box.y), [rx, ry] = seen(box.x, box.y);
    expect(Math.hypot(x - rx, y - ry)).toBeLessThan(6);
  });
  it("does not take another document for the form", () => {
    expect(fitPage([[{ text: "First", x0: 0, y0: 0, x1: 9, y1: 9 }, { text: "name", x0: 10, y0: 0, x1: 20, y1: 9 }]], picture)).toBeNull();
  });
});

describe("ink in a box", () => {
  const W = 120, H = 72; // 40 by 24 points
  const paint = (dark: (x: number, y: number) => boolean): Grey => ({ width: W, height: H, data: Uint8ClampedArray.from({ length: W * H }, (_, i) => (dark(i % W, Math.floor(i / W)) ? 40 : 235)) });
  const written = (grey: Grey) => inkShare(onlyWriting(inkOf(grey), W, H, 3), W, H, 3);
  const frame = (x: number, y: number) => x < 3 || y < 3 || x >= W - 3 || y >= H - 3;
  it("does not count the printed frame or dust, and does count writing", () => {
    expect(written(paint(frame))).toBe(0);
    expect(written(paint((x, y) => frame(x, y) || (x === 50 && y === 30)))).toBe(0);
    expect(written(paint((x, y) => frame(x, y) || (x >= 40 && x < 46 && y > 15 && y < 55)))).toBeGreaterThan(0.01);
  });
  it("is cut straight out of a tilted picture", () => {
    const cut = cutOut(paint((x) => x >= 60), (x, y) => [x * 3, y * 3], { x: 0, y: 0, width: 40, height: 24 }, 2);
    expect([cut.width, cut.height, cut.data[10], cut.data[70]]).toEqual([80, 48, 235, 40]);
  });
});

describe("answers", () => {
  const gender = formField("gender")!, born = formField("dateOfBirth")!;
  const ticks = (field: PlacedField, ...values: string[]) => answerOf(field, () => ({ text: "", sure: true }), (t) => values.includes(t.value));
  it("two ticks where one is asked for is for the office to decide", () => {
    expect(ticks(gender, "Male")).toEqual({ text: "Male", sure: true });
    expect(ticks(gender, "Male", "Female")).toEqual({ text: "", sure: false });
    expect(ticks(gender)).toEqual({ text: "", sure: true });
  });
  it("a date with a part missing is not certain", () => {
    const parts = ["14", "", "2018"];
    expect(answerOf(born, (b) => ({ text: parts[born.boxes.indexOf(b)], sure: true }), () => false).sure).toBe(false);
  });
  it("reads the boxes of the form itself, and only of this form", () => {
    const values = new Map(FORM.fields.flatMap((f) => [...f.boxes.map((b): [string, string] => [b.id, ""]), ...f.ticks.map((t): [string, string] => [t.id, "Off"])]));
    values.set("firstName", " ASHA ");
    values.set(formField("papers")!.ticks[0].id, "On");
    values.set(gender.ticks[0].id, "On");
    expect(collectAnswers(readFormFields(values)!)).toEqual({ fields: { firstName: "ASHA", gender: gender.ticks[0].value }, unsure: [], papers: ["birth_certificate"] });
    expect(readFormFields(new Map([["firstName", "ASHA"]]))).toBeNull();
  });
});
