import { areasToTry } from "@/lib/qr-decode";

test("a photo is searched whole first, then in overlapping parts that together cover all of it", () => {
  const [first, second, ...parts] = areasToTry(3000, 4000);
  expect([first[0], second[0]]).toEqual([{ x: 0, y: 0, width: 3000, height: 4000 }, { x: 0, y: 0, width: 3000, height: 4000 }]);
  for (const [area] of parts) expect(area.x + area.width <= 3000 && area.y + area.height <= 4000).toBe(true);
  // A code of up to a quarter of the page is whole inside at least one part, wherever it is printed.
  for (let x = 0; x <= 2250; x += 50) for (let y = 0; y <= 3250; y += 50)
    expect(parts.some(([a]) => x >= a.x && y >= a.y && x + 750 <= a.x + a.width && y + 750 <= a.y + a.height)).toBe(true);
});

test("a small picture is not cut up", () => expect(areasToTry(400, 500)).toHaveLength(2));
