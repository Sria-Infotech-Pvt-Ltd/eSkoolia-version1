import { fireEvent, render, screen } from "@testing-library/react";
import ReasonDialog from "@/components/attendance/ReasonDialog";
import { joinDayNote, splitDayNote, studentNoteFields } from "@/lib/attendance-notes";

describe("a day's note", () => {
  it("keeps the reason apart from notes added later", () => {
    const { reason, notes } = splitDayNote("Fever|||Parent called|||Back tomorrow", true);
    expect(reason).toBe("Fever");
    expect(notes.map((n) => n.text)).toEqual(["Parent called", "Back tomorrow"]);
    expect(joinDayNote(reason, notes)).toBe("Fever|||Parent called|||Back tomorrow");
  });

  it("has no reason on a normal day, unless the school approved a late arrival", () => {
    expect(splitDayNote("Forgot the diary", false)).toMatchObject({ reason: null, notes: [{ text: "Forgot the diary" }] });
    expect(splitDayNote("School approved: dentist", false).reason).toBe("School approved: dentist");
  });

  it("adding or removing a note never touches the reason", () => {
    const { reason, notes } = splitDayNote("Fever|||Parent called", true);
    expect(joinDayNote(reason, [...notes, { text: "Sent homework" }])).toBe("Fever|||Parent called|||Sent homework");
    expect(joinDayNote(reason, [])).toBe("Fever");
  });

  it("the first note of an absence without a reason becomes its reason", () => {
    expect(studentNoteFields(joinDayNote(null, [{ text: "Out of town" }]), true)).toMatchObject({ absent_reason: "Out of town", notes_count: 0 });
  });
});

describe("the reason window", () => {
  const open = (props = {}) => {
    const onConfirm = jest.fn(), onCancel = jest.fn();
    render(<ReasonDialog who="Asha Rao" people="student" onConfirm={onConfirm} onCancel={onCancel} {...props} />);
    return { onConfirm, onCancel };
  };

  it("cannot be confirmed without a reason, and a blank one does not count", () => {
    const { onConfirm } = open();
    const save = screen.getByRole("button", { name: "Mark Absent" });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "   " } });
    expect(save).toBeDisabled();
    fireEvent.keyDown(screen.getByLabelText("Reason"), { key: "Enter" });
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("gives back the chosen or typed reason", () => {
    const { onConfirm } = open({ kind: "late" });
    fireEvent.click(screen.getByRole("button", { name: "Missed the bus" }));
    fireEvent.click(screen.getByRole("button", { name: "Mark as Late" }));
    expect(onConfirm).toHaveBeenLastCalledWith("Missed the bus");
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: " Flat tyre " } });
    fireEvent.click(screen.getByRole("button", { name: "Mark as Late" }));
    expect(onConfirm).toHaveBeenLastCalledWith("Flat tyre");
  });

  it("opens with the saved reason so it can be changed, and Cancel saves nothing", () => {
    const { onConfirm, onCancel } = open({ initialReason: "Family function" });
    expect(screen.getByLabelText("Reason")).toHaveValue("Family function");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
