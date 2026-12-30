"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Inbox } from "lucide-react";
import { getInboxCount, INBOX_CHANGED } from "@/lib/api/inbox";
import s from "./inbox.module.css";

/** In the top bar of every portal: how much waits for this person, and the way there. */
export function InboxButton({ href }: { href: string }) {
  const [count, setCount] = useState(0);
  const load = useCallback(() => {
    if (document.visibilityState === "visible") getInboxCount().then((answer) => setCount(answer.total)).catch(() => undefined);
  }, []);
  useEffect(() => {
    load();
    const every = window.setInterval(load, 90_000);
    window.addEventListener(INBOX_CHANGED, load);
    document.addEventListener("visibilitychange", load);
    return () => { window.clearInterval(every); window.removeEventListener(INBOX_CHANGED, load); document.removeEventListener("visibilitychange", load); };
  }, [load]);
  return (
    <Link href={href} className={s.button} aria-label={count ? `Inbox, ${count} waiting` : "Inbox"} title="Inbox">
      <Inbox size={17} />{count > 0 && <b>{count > 99 ? "99+" : count}</b>}
    </Link>
  );
}
