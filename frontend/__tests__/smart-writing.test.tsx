import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { RemarkBox, nextRemark } from "@/components/exams/RemarkBox";
import { classmatesChoice, withSuggestion } from "@/components/students/StudentMultiClassPanel";
import { UPDATE_IDEAS, blanksIn } from "@/lib/update-ideas";

jest.mock("next/navigation", () => ({ useRouter: () => ({ push: jest.fn() }), usePathname: () => "/" }));

function Box({ ask }: { ask: () => Promise<string[] | undefined> }) {
  const [text, setText] = useState("");
  return <RemarkBox name="Asha Rao" value={text} onChange={setText} ask={ask} />;
}

test("the star writes a remark, again gives another, and what the teacher types stays", async () => {
  render(<Box ask={async () => ["One", "Two"]} />);
  const star = screen.getByLabelText("Smart remark for Asha Rao");
  const box = screen.getByLabelText("Remark for Asha Rao");
  for (const expected of ["One", "Two", "One"]) {
    await act(async () => { fireEvent.click(star); });
    expect(box).toHaveValue(expected);
  }
  fireEvent.change(box, { target: { value: "My own words" } });
  expect(box).toHaveValue("My own words");
  expect(nextRemark(["One", "Two"], "My own words")).toBe("One");
});

test("without a mark it says what is missing, and a failure is shown", async () => {
  const { unmount } = render(<Box ask={async () => []} />);
  await act(async () => { fireEvent.click(screen.getByLabelText("Smart remark for Asha Rao")); });
  expect(screen.getByRole("status")).toHaveTextContent("Enter a mark first");
  unmount();
  render(<Box ask={async () => { throw new Error("No connection"); }} />);
  await act(async () => { fireEvent.click(screen.getByLabelText("Smart remark for Asha Rao")); });
  expect(screen.getByRole("status")).toHaveTextContent("No connection");
});

test("subjects are suggested from classmates' choices, one language only once", () => {
  const picked = classmatesChoice({
    second_language: [{ name: "Hindi", count: 9 }], third_language: [{ name: "Hindi", count: 5 }, { name: "French", count: 3 }], sport: [{ name: "Kho-Kho", count: 7 }],
  });
  expect(picked).toEqual({ second_language: "Hindi", third_language: "French", sport: "Kho-Kho" });
  expect(classmatesChoice(undefined)).toEqual({});
  expect(withSuggestion({ sport: ["Chess"], second_language: "" }, picked)).toEqual({ sport: ["Chess", "Kho-Kho"], second_language: "Hindi", third_language: "French" });
});

test("the ideas for class updates show what is still to fill in and fit the boxes", () => {
  expect(blanksIn("Test on [date], bring [items] on [date]")).toEqual(["[date]", "[items]"]);
  UPDATE_IDEAS.forEach((idea) => { expect(idea.title.length).toBeLessThan(150); expect(blanksIn(idea.title + idea.message).length).toBeGreaterThan(0); });
});
