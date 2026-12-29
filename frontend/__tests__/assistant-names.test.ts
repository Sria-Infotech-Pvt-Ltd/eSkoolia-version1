/** The assistant must not mistake part of a name for a command. */
import { ManifestFuzzyResolver } from "@/lib/bot/resolvers/ManifestFuzzyResolver";
import type { BotContext, ResolvedIntent } from "@/types/bot";

const context = { can: () => true, hasFeature: () => true, lastViewedEntity: null } as unknown as BotContext;
const asked: string[] = [];
beforeEach(() => {
  asked.length = 0;
  global.fetch = jest.fn(async (url: string) => {
    asked.push(new URL(url, "http://x").searchParams.get("search") ?? "");
    return { ok: true, json: async () => [{ id: 7, first_name: "Sahithi", last_name: "Pillai" }] };
  }) as unknown as typeof fetch;
});
const resolve = async (text: string) => (await new ManifestFuzzyResolver().resolve(text, context)) as ResolvedIntent;

test("a surname containing \"ill\" is looked up as a name", async () => {
  expect((await resolve("Pillai")).manifest.id).toBe("students");
  expect(asked).toEqual(["pillai"]);
});

test("marking that student absent keeps the whole name and invents no illness", async () => {
  const intent = await resolve("mark Sahithi Pillai absent");
  expect(asked).toEqual(["sahithi pillai"]);
  expect(intent.action?.id).toBe("mark-absent");
  expect(intent.params).toMatchObject({ student_id: 7, notes: "Reported via Ask eSkoolia" });
  expect((await resolve("mark Sahithi Pillai absent, she is ill")).params).toMatchObject({ notes: "Unwell" });
});

test("being refused is not reported as \"no such student\"", async () => {
  global.fetch = jest.fn(async () => ({ ok: false, status: 403 })) as unknown as typeof fetch;
  await expect(resolve("Pillai")).rejects.toMatchObject({ status: 403 });
});
