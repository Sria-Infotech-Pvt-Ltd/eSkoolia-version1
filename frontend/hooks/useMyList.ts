import { useCallback, useEffect, useRef, useState } from "react";
import { apiRequestWithRefresh } from "@/lib/api-auth";

/** A person's own short list (to-dos, calls) kept on the server: every change is shown at once and put back if it was not saved. */
export function useMyList<T extends { id: number }>(path: string) {
  const [items, setItems] = useState<T[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const shown = useRef(items);
  shown.current = items;

  const send = useCallback(
    <R,>(address: string, method: string, body?: object) =>
      apiRequestWithRefresh<R>(address, {
        method, silent401: true,
        ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
      }),
    [],
  );

  const load = useCallback(async () => {
    try {
      const list = await apiRequestWithRefresh<T[]>(path, { silent401: true });
      setItems(Array.isArray(list) ? list : []);
      setError(null);
    } catch {
      setError("Could not load this list.");
    } finally {
      setLoading(false);
    }
  }, [path]);
  useEffect(() => { void load(); }, [load]);

  /** True when it was saved, so the caller may empty its boxes. */
  const add = useCallback(async (values: Partial<T>) => {
    try {
      const made = await send<T>(path, "POST", values);
      setItems((now) => [made, ...now]);
      setError(null);
      return true;
    } catch {
      setError("Not saved. Please try again.");
      return false;
    }
  }, [path, send]);

  const change = useCallback(async (id: number, values: Partial<T>) => {
    const before = shown.current.find((item) => item.id === id);
    setItems((now) => now.map((item) => (item.id === id ? { ...item, ...values } : item)));
    try {
      await send(`${path}${id}/`, "PATCH", values);
      setError(null);
      return true;
    } catch {
      if (before) setItems((now) => now.map((item) => (item.id === id ? before : item)));
      setError("That change was not saved. Please try again.");
      return false;
    }
  }, [path, send]);

  const remove = useCallback(async (id: number) => {
    const before = shown.current;
    setItems((now) => now.filter((item) => item.id !== id));
    try {
      await send(`${path}${id}/`, "DELETE");
      setError(null);
    } catch {
      setItems(before);
      setError("Not removed. Please try again.");
    }
  }, [path, send]);

  return { items, loading, error, load, add, change, remove };
}
