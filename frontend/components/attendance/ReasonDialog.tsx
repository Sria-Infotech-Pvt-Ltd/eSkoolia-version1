'use client';
/** Asks why someone is absent or late. Nothing is saved until there is a reason; Cancel changes nothing. */
import React, { useEffect, useState } from 'react';

const STUDENT_REASONS = {
  absent: ['Parent applied leave', 'Parent informed — student is sick', 'No intimation'],
  late: ['Overslept', 'Missed the bus', 'No reason provided'],
};
const STAFF_REASONS = {
  absent: ['Personal leave', 'Medical/Sick leave', 'No intimation'],
  late: ['Traffic', 'Vehicle trouble', 'Informed in advance'],
};

/** A first draft to correct. It is never saved without being looked at. */
function draftReason(who: string, kind: 'absent' | 'late') {
  const drafts = kind === 'absent'
    ? [`${who} is unwell and informed us in advance.`, `${who} has a medical appointment.`, `${who} is away for a family function.`]
    : [`${who} was held up in traffic.`, `${who} came late because of the rain.`, `${who} had to finish something at home first.`];
  return drafts[Math.floor(Date.now() / 1000) % drafts.length];
}

interface Props {
  /** "Asha Rao", or "12 students" for several at once. */
  who: string;
  people: 'student' | 'staff';
  kind?: 'absent' | 'late';
  initialReason?: string | null;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
}

export default function ReasonDialog({ who, people, kind = 'absent', initialReason, onConfirm, onCancel }: Props) {
  const reasons = (people === 'staff' ? STAFF_REASONS : STUDENT_REASONS)[kind];
  const before = initialReason?.trim() ?? '';
  const [selected, setSelected] = useState(reasons.includes(before) ? before : '');
  const [custom, setCustom] = useState(reasons.includes(before) ? '' : before);
  const [drafted, setDrafted] = useState(false);

  const reason = custom.trim() || selected;
  const color = kind === 'absent' ? '#C2264E' : '#B4721B';
  const title = before ? `Reason for ${who}` : `Mark ${who} ${kind === 'absent' ? 'Absent' : 'Late'}`;
  const save = () => { if (reason) onConfirm(reason); };

  useEffect(() => {
    const close = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel(); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [onCancel]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={onCancel}>
      <div role="dialog" aria-modal="true" aria-label={title}
        className="bg-white rounded-xl shadow-xl w-[420px] max-w-[92vw] overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="px-5 py-4 border-b border-[#F0F0F6]">
          <div className="flex items-center gap-2 mb-0.5">
            <span className="w-5 h-5 rounded-full flex items-center justify-center shrink-0" style={{ background: kind === 'absent' ? '#FCE8EE' : '#FDF1DC' }}>
              <svg className="w-3 h-3" style={{ color }} fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24">
                <circle cx={12} cy={12} r={10} />
                <path d={kind === 'absent' ? 'm15 9-6 6M9 9l6 6' : 'M12 6v6l4 2'} />
              </svg>
            </span>
            <h3 className="text-[14px] font-semibold text-[#0B0B14] m-0">{title}</h3>
          </div>
          <p className="text-[12px] text-[#6B6B7B] m-0 ml-7">A reason is needed. You can change it later.</p>
          <div className="ml-7 mt-2">
            <button type="button" onClick={() => { setSelected(''); setCustom(draftReason(who, kind)); setDrafted(true); }}
              className="h-7 px-3 text-[10px] font-semibold text-[#4C1D95] bg-[#F5F3FF] border border-[#DDD6FE] rounded-lg cursor-pointer hover:bg-[#EDE9FE] transition-colors">
              AI Suggest Reason
            </button>
          </div>
        </div>

        <div className="px-5 pt-4 pb-3 flex flex-col gap-2">
          <p className="text-[10px] font-bold uppercase tracking-wide text-[#9CA0AE] m-0 mb-1">Quick reasons</p>
          {reasons.map((r) => (
            <button key={r} type="button" aria-pressed={selected === r && !custom} onClick={() => { setSelected(r); setCustom(''); }}
              className={`text-left px-3 py-2.5 rounded-lg text-[12px] font-medium border transition-colors cursor-pointer ${
                selected === r && !custom
                  ? kind === 'absent' ? 'bg-[#FCE8EE] border-[#C2264E]/40 text-[#7C1030]' : 'bg-[#FDF1DC] border-[#B4721B]/50 text-[#7A4A0F]'
                  : 'bg-[#FAFAFD] border-[#E6E6EC] text-[#3A3A4A] hover:bg-[#F4F4F8]'
              }`}>
              {r}
            </button>
          ))}
          <input type="text" maxLength={250} placeholder="Or type a custom reason…" aria-label="Reason" value={custom}
            onChange={(e) => { setCustom(e.target.value); setSelected(''); setDrafted(false); }}
            onKeyDown={(e) => { if (e.key === 'Enter') save(); }}
            className="mt-1 w-full px-3 py-2 rounded-lg border border-[#E6E6EC] text-[12px] text-[#0B0B14] placeholder:text-[#9CA0AE] outline-none focus:border-[#4729F4] transition-colors" />
          {drafted && <p className="m-0 text-[11px] text-[#B4721B]">This is only a draft. Change it to what really happened.</p>}
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-3 bg-[#FAFAFD] border-t border-[#F0F0F6]">
          <button type="button" onClick={onCancel}
            className="h-8 px-3 text-[11px] font-semibold text-[#3A3A4A] bg-white border border-[#E6E6EC] rounded-lg cursor-pointer hover:bg-[#F4F4F8] transition-colors">
            Cancel
          </button>
          <button type="button" onClick={save} disabled={!reason} style={{ background: color }}
            className="h-8 px-4 text-[11px] font-semibold text-white rounded-lg border-none cursor-pointer hover:brightness-90 transition disabled:opacity-40 disabled:cursor-not-allowed">
            {before ? 'Save Reason' : kind === 'absent' ? 'Mark Absent' : 'Mark as Late'}
          </button>
        </div>
      </div>
    </div>
  );
}
