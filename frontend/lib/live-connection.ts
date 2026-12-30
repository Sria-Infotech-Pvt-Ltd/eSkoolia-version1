import { API_BASE_URL } from "@/lib/api";
import { getAccessToken } from "@/lib/auth";

const FIRST_WAIT = 3_000;
const LONGEST_WAIT = 60_000;

export type LiveStatus = "connecting" | "connected" | "disconnected";

/**
 * Keeps a live connection open until the returned function is called. After a drop it tries again with the newest
 * sign-in, waiting longer each time so a server that is down is not flooded. The token travels in a header, never
 * in the address, because servers write addresses to their logs.
 */
export function keepLive(path: string, onMessage: (data: unknown) => void, onStatus?: (status: LiveStatus) => void): () => void {
  let socket: WebSocket | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let wait = FIRST_WAIT;
  let stopped = !API_BASE_URL;

  const later = () => {
    if (stopped) return;
    onStatus?.("disconnected");
    timer = setTimeout(connect, wait);
    wait = Math.min(wait * 2, LONGEST_WAIT);
  };

  function connect() {
    if (stopped) return;
    const token = getAccessToken();
    if (!token) return later();
    onStatus?.("connecting");
    socket = new WebSocket(API_BASE_URL.replace(/^http/, "ws") + path, ["bearer", token]);
    socket.onopen = () => { wait = FIRST_WAIT; onStatus?.("connected"); };
    socket.onmessage = (event: MessageEvent<string>) => {
      let data: unknown;
      try { data = JSON.parse(event.data); } catch { return; }
      onMessage(data);
    };
    socket.onclose = later; // also follows every error
  }

  connect();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    socket?.close();
  };
}
