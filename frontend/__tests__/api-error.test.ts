import { ExamsApiError, makeAllAdmitCards } from "@/hooks/useExamsApi";
import { createStaff, HrApiError } from "@/hooks/useHrApi";

jest.mock("@/lib/auth", () => ({ getAccessToken: () => "t", getRefreshToken: () => "r", setAuthTokens: jest.fn(), clearAuthTokens: jest.fn() }));

const refuse = (body: object) => { global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 400, json: async () => body }) as never; };

describe("a refusal reaches the page with the server's reason", () => {
  it("shows an exam page why", async () => {
    refuse({ success: false, message: "Make the timetable first.", errors: {} });
    const error = await makeAllAdmitCards(1).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ExamsApiError);
    expect((error as Error).message).toBe("Make the timetable first.");
  });

  it("tells staff onboarding which field is wrong", async () => {
    refuse({ success: false, message: "Validation failed", errors: { mobile: ["This number is in use."] } });
    const error = await createStaff({}).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HrApiError);
    expect((error as InstanceType<typeof HrApiError>).errors).toEqual({ mobile: ["This number is in use."] });
  });
});
