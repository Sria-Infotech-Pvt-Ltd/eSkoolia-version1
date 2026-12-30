import { keepLive } from "@/lib/live-connection";

let token = "first";
jest.mock("@/lib/api", () => ({ API_BASE_URL: "https://school.example.com" }));
jest.mock("@/lib/auth", () => ({ getAccessToken: () => token }));

class FakeSocket {
  static all: FakeSocket[] = [];
  onopen?: () => void; onclose?: () => void; onmessage?: (event: { data: string }) => void;
  close = jest.fn();
  constructor(public url: string, public protocols: string[]) { FakeSocket.all.push(this); }
}

beforeEach(() => { jest.useFakeTimers(); FakeSocket.all = []; token = "first"; (global as { WebSocket: unknown }).WebSocket = FakeSocket; });
afterEach(() => jest.useRealTimers());

it("keeps the token out of the address and passes messages on", () => {
  const heard = jest.fn();
  keepLive("/ws/chat/", heard);
  const [socket] = FakeSocket.all;
  expect(socket.url).toBe("wss://school.example.com/ws/chat/");
  expect(socket.protocols).toEqual(["bearer", "first"]);
  socket.onmessage?.({ data: "not json" });
  socket.onmessage?.({ data: '{"type":"chat_message"}' });
  expect(heard.mock.calls).toEqual([[{ type: "chat_message" }]]);
});

it("comes back with the newest sign-in, waits longer each time, and stops when asked", () => {
  const stop = keepLive("/ws/chat/", jest.fn());
  token = "renewed";
  FakeSocket.all[0].onclose?.();
  jest.advanceTimersByTime(3000);
  expect(FakeSocket.all[1].protocols[1]).toBe("renewed");
  FakeSocket.all[1].onclose?.();
  jest.advanceTimersByTime(5999);
  expect(FakeSocket.all).toHaveLength(2);
  jest.advanceTimersByTime(1);
  expect(FakeSocket.all).toHaveLength(3);
  stop();
  FakeSocket.all[2].onclose?.();
  jest.advanceTimersByTime(600_000);
  expect(FakeSocket.all).toHaveLength(3);
});
