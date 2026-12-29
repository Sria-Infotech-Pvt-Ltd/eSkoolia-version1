'use client';

/** New temporary passwords after a bulk reset. The server shows them once, so they must be saved from here. */
import { useState } from 'react';
import { saveCsv } from '@/lib/csv';
import type { LoginSlip } from '@/lib/login-permission/api';

export function LoginSlips({ slips, onClose }: { slips: LoginSlip[]; onClose: () => void }) {
  const [saved, setSaved] = useState(slips.length === 0);

  function download() {
    saveCsv('new-passwords.csv', [['Name', 'Username', 'Temporary password'], ...slips.map((s) => [s.name, s.username, s.password])]);
    setSaved(true);
  }

  return (
    <div className="fixed inset-0 z-[150] flex items-center justify-center p-4 bg-black/40" role="dialog" aria-modal="true" aria-label="New passwords">
      <div className="w-full max-w-lg rounded-2xl bg-[var(--bg-1)] border border-[var(--bd)] shadow-2xl p-6">
        <h2 className="text-lg font-semibold text-[var(--ink-1)]">{slips.length ? `New passwords for ${slips.length} ${slips.length === 1 ? 'person' : 'people'}` : 'No passwords were reset'}</h2>
        <p className="text-sm text-[var(--ink-2)] mt-1 mb-4">
          {slips.length
            ? 'These are shown only now. Download the list and hand each person their own password. They must change it when they sign in.'
            : 'Your own login and admin logins are left out of a bulk reset.'}
        </p>
        {slips.length > 0 && (
          <div className="max-h-64 overflow-auto border border-[var(--bd)] rounded-xl mb-4">
            <table className="w-full text-sm">
              <tbody>
                {slips.map((s) => (
                  <tr key={s.username} className="border-b border-[var(--bd)]">
                    <td className="px-3 py-2">{s.name}</td><td className="px-3 py-2">{s.username}</td><td className="px-3 py-2 font-mono">{s.password}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex gap-2 justify-end">
          {slips.length > 0 && <button onClick={download} className="px-4 py-2 rounded-xl bg-[var(--pu)] text-white text-sm font-semibold">Download list</button>}
          <button onClick={() => { if (saved || confirm('The passwords have not been downloaded and cannot be shown again. Close anyway?')) onClose(); }}
            className="px-4 py-2 rounded-xl border border-[var(--bd)] text-sm font-medium text-[var(--ink-2)]">Close</button>
        </div>
      </div>
    </div>
  );
}
