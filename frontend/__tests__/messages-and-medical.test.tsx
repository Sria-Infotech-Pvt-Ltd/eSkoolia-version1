import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { linesOf, StudentMedical } from "@/components/students/StudentMedical";
import { HealthFlags } from "@/components/students/MedicalInfo";
import { whatsApp } from "@/components/widgets/cockpit/CallsQueue";
import { dayName, mergeMessages, whenShort, type ChatMessage } from "@/lib/messages-api";
import { withoutMedical } from "@/lib/student-cleared-fields";
import { apiRequestWithRefresh } from "@/lib/api-auth";

jest.mock("@/lib/api-auth", () => ({ apiRequestWithRefresh: jest.fn() }));
const api = apiRequestWithRefresh as jest.Mock;
const message = (id: number, is_read = false): ChatMessage => ({ id, from_me: true, subject: "", body: `m${id}`, created_at: "", is_read, read_at: null, about: "" });

const RECORD = {
  allergies: ["Peanuts"], conditions: [], medicines: "", blood_group: "O+", doctor: "", notes: "", vaccinations: [], vision: "", height_cm: null, weight_kg: null,
  support: [], support_notes: "", emergency_name: "", emergency_phone: "", sick_bay: [], changes: [],
};
const STORED = { allergies: ["Peanuts"], medical_conditions: [], current_medications: "", treating_doctor: "", medical_notes: "", vaccinations: ["bcg"], vision: "", height_cm: null, weight_kg: null };

describe("messages", () => {
  it("puts new answers over old ones without doubles", () => {
    expect(mergeMessages([message(1), message(2)], [message(3), message(2, true)]).map((m) => [m.id, m.is_read])).toEqual([[1, false], [2, true], [3, false]]);
  });
  it("names the days", () => {
    const now = new Date(2026, 11, 30, 12);
    expect(dayName(new Date(2026, 11, 30, 8).toISOString(), now)).toBe("Today");
    expect(dayName(new Date(2026, 11, 29, 8).toISOString(), now)).toBe("Yesterday");
    expect(whenShort(new Date(2026, 11, 27, 8).toISOString(), now)).toBe("27 Dec");
  });
});

it("makes a WhatsApp link from an Indian number", () => {
  expect(whatsApp("098480 00001")).toBe("https://wa.me/919848000001");
  expect(whatsApp("+91 98480-00001")).toBe("https://wa.me/919848000001");
});

describe("medical information", () => {
  beforeEach(() => api.mockReset());

  it("shows nothing for a healthy student", () => {
    const { container } = render(<HealthFlags health={{ allergies: [], conditions: [], medicines: "" }} />);
    expect(container.innerHTML).toBe("");
  });
  it("reads one entry from each line", () => expect(linesOf(" Peanuts \n\nDust\nPeanuts")).toEqual(["Peanuts", "Dust"]));
  it("is left out of an edit by someone who may not change it", () => {
    expect(withoutMedical({ first_name: "Asha", allergies: [], medical_notes: "" }, true)).toEqual({ first_name: "Asha" });
    expect(withoutMedical({ allergies: [] }, false)).toEqual({ allergies: [] });
  });
  it("is read only for the office", async () => {
    api.mockResolvedValue({ ...RECORD, can_change: false });
    render(<StudentMedical studentId={5} />);
    expect(await screen.findByText(/Only the school admin can change it/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Change it/ })).toBeNull();
  });
  it("is saved whole by the admin", async () => {
    api.mockResolvedValue({ ...RECORD, can_change: true, form: STORED, vaccines: { bcg: "BCG", hpv: "HPV" } });
    const saved = jest.fn();
    render(<StudentMedical studentId={5} onSaved={saved} />);
    fireEvent.click(await screen.findByRole("button", { name: /Change it/ }));
    fireEvent.change(screen.getByLabelText("Allergies"), { target: { value: "Peanuts\nMilk" } });
    fireEvent.click(screen.getByLabelText("HPV"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saved).toHaveBeenCalled());
    const [address, request] = api.mock.calls.find(([, options]) => options.method === "PATCH");
    expect(address).toBe("/api/v1/students/students/5/");
    expect(JSON.parse(request.body)).toEqual({ ...STORED, allergies: ["Peanuts", "Milk"], vaccinations: ["bcg", "hpv"] });
  });
});
