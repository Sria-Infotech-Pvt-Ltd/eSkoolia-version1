"use client";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { ErpPage } from "@/components/common/ErpPage";
import { getInbox, INBOX_CHANGED, type InboxBox, type InboxItem } from "@/lib/api/inbox";
import { InboxCard } from "./InboxCard";
import { NewRequest } from "./NewRequest";
import s from "./inbox.module.css";

const FEW = 4;
type Tab = InboxBox | "others";
const EMPTY: Record<Tab, string> = {
  waiting: "Nothing is waiting for you.", others: "Nothing is waiting for anybody else.", sent: "You have not asked for anything yet. Use New request.", done: "What you settle shows here for 90 days.",
};

/** Everything that waits for a person, from every part of the school, in one place; and everything they asked for. */
export function InboxPage() {
  const [tab, setTab] = useState<Tab>("waiting");
  const [lists, setLists] = useState<Partial<Record<Tab, InboxItem[]>>>({});
  const [problem, setProblem] = useState("");
  const [said, setSaid] = useState("");
  const [asking, setAsking] = useState(false);
  const [whole, setWhole] = useState<string[]>([]); // groups opened in full; a long one never buries the others
  const turn = useRef(0);

  const load = useCallback(async (box: InboxBox) => {
    const mine = ++turn.current;
    try {
      const { results, others } = await getInbox(box);
      if (mine !== turn.current) return;
      setLists((old) => ({ ...old, [box]: results, ...(box === "waiting" ? { others } : {}) }));
      setProblem("");
      if (box === "sent") window.dispatchEvent(new Event(INBOX_CHANGED)); // the answers count as seen now
    } catch {
      if (mine === turn.current) setProblem("The inbox could not be loaded. Please try again.");
    }
  }, []);
  const box: InboxBox = tab === "others" ? "waiting" : tab;
  useEffect(() => { void load(box); }, [box, load]);

  const rows = lists[tab];
  const waiting = lists.waiting?.length ?? 0;
  const others = lists.others?.length ?? 0;
  const tabs: [Tab, string, number][] = [["waiting", "Waiting for me", waiting], ...(others || tab === "others" ? [["others", "Waiting for others", others] as [Tab, string, number]] : []), ["sent", "My requests", 0], ["done", "Settled by me", 0]];
  const open = (next: Tab) => { setTab(next); setSaid(""); };

  return (
    <ErpPage title="My" accent="Inbox" sub="Requests, approvals and answers from the whole school, in one place"
      actions={asking ? undefined : <button type="button" className="erp-btn erp-btn--primary" onClick={() => { setAsking(true); setSaid(""); }}><Plus size={14} />New request</button>}>
      {asking && <NewRequest onClose={() => setAsking(false)} onSent={() => { setAsking(false); setTab("sent"); setSaid("Sent. The answer will show here."); void load("sent"); }} />}
      <div className={s.top}>
        <div className="erp-tabs" role="tablist" aria-label="Inbox">
          {tabs.map(([key, words, count]) => <button key={key} type="button" role="tab" className="erp-tab" aria-selected={tab === key} onClick={() => open(key)}>{words}{count > 0 && <span className="erp-tab__count">{count}</span>}</button>)}
        </div>
      </div>
      <div className={s.stack}>
        {said && <p className={s.said} role="status">{said}</p>}
        {problem && <p className={`${s.said} ${s.bad}`} role="alert">{problem} <button type="button" className="erp-btn erp-btn--small" onClick={() => void load(box)}>Try again</button></p>}
        {!rows && !problem && <p className={s.muted}>Opening…</p>}
        {rows && !rows.length && <div className="erp-empty"><strong>{EMPTY[tab]}</strong></div>}
        {tab === "waiting" || tab === "others"
          ? [...new Set((rows ?? []).map((one) => one.group))].map((group) => {
            const ofGroup = (rows ?? []).filter((one) => one.group === group);
            const shown = whole.includes(group) ? ofGroup : ofGroup.slice(0, FEW);
            return (
              <Fragment key={group}>
                <h2 className={s.group}>{group}{ofGroup.length > FEW ? ` (${ofGroup.length})` : ""}</h2>
                {shown.map((one) => <InboxCard key={one.key} item={one} onDone={(text) => { setSaid(text); void load(box); }} />)}
                {shown.length < ofGroup.length && <div><button type="button" className="erp-btn" onClick={() => setWhole([...whole, group])}>Show all {ofGroup.length}</button></div>}
              </Fragment>
            );
          })
          : rows?.map((one) => <InboxCard key={one.key} item={one} onDone={(text) => { setSaid(text); void load(box); }} />)}
      </div>
    </ErpPage>
  );
}
