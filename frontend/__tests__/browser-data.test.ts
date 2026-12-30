import { putAway, takeOver } from "@/lib/browser-data";

const token = (id: number) => `x.${btoa(JSON.stringify({ user_id: id }))}.y`;
const DRAFT = "students:add:drafts:v2";

beforeEach(() => localStorage.clear());

it("keeps an unfinished admission for its owner and hides it from the next person", () => {
  takeOver(token(1));
  localStorage.setItem(DRAFT, "asha");
  localStorage.setItem("eskoolia_calls_queue", "[phones]");
  putAway(token(1));
  expect(localStorage.getItem(DRAFT)).toBeNull();
  expect(localStorage.getItem("eskoolia_calls_queue")).toBeNull();

  takeOver(token(2));
  expect(localStorage.getItem(DRAFT)).toBeNull();
  putAway(token(2));

  takeOver(token(1));
  expect(localStorage.getItem(DRAFT)).toBe("asha");
});

it("protects the draft when the last session ended without signing out", () => {
  takeOver(token(1));
  localStorage.setItem(DRAFT, "asha");
  takeOver(token(2));
  expect(localStorage.getItem(DRAFT)).toBeNull();
  takeOver(token(1));
  expect(localStorage.getItem(DRAFT)).toBe("asha");
});

it("does not lose a draft made before owners were noted, or while the session is renewed", () => {
  localStorage.setItem(DRAFT, "asha");
  putAway(token(1));
  takeOver(token(1));
  expect(localStorage.getItem(DRAFT)).toBe("asha");
  localStorage.setItem(DRAFT, "asha and ravi");
  takeOver(token(1));
  expect(localStorage.getItem(DRAFT)).toBe("asha and ravi");
});

it("never stops a sign-in, whatever is stored", () => {
  localStorage.setItem("eskoolia_kept:1", "broken");
  expect(() => takeOver(token(1))).not.toThrow();
  expect(() => takeOver("not a token")).not.toThrow();
});
