'use client';

/**
 * inspireHubStore: competitions and results, kept on the server so every computer sees the same data.
 *
 *  load()            reads all events of the school into memory (list/get/aggregates read from there)
 *  saveDraft(comp)   creates or updates one event with its results
 *  finalize(comp)    the same, and marks it finished
 *  remove(id)        deletes it
 *  localEvents() / importLocal()   events an older version left in this browser only
 */
import { apiRequestWithRefresh } from '@/lib/api-auth';

const URL_HUB = '/api/v1/competitions/competitions/hub/';
const OLD_KEY = 'inspirehub:competitions:v1';
const DETAILS = ['sport_type', 'house_a', 'house_b', 'classes', 'class_name', 'sections'];
const ROW_DETAILS = ['team_role', '_team_id', '_team_name', 'ai_meta'];
const LABEL = { consolation: 'Consolation', participation: 'Participation', not_participated: 'Not Participated' };
const CODE = Object.fromEntries(Object.entries(LABEL).map(([code, label]) => [label, code]));

let rows = [];
let version = 0;
let queue = Promise.resolve();
const listeners = new Set();
const changed = () => { version += 1; listeners.forEach((f) => f()); };

function titleCase(s) {
  if (!s || typeof s !== 'string') return s;
  const small = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'vs', 'via']);
  return s.trim().split(/\s+/).map((w, i) => {
    if (/^[A-Z]{2,}$/.test(w)) return w;
    if (i > 0 && small.has(w.toLowerCase())) return w.toLowerCase();
    return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
  }).join(' ');
}

const pick = (from, keys) => Object.fromEntries(keys.filter((k) => from[k] !== undefined && from[k] !== null).map((k) => [k, from[k]]));

export function fromServer(event) {
  return { ...event, results: (event.results || []).map((r) => ({ ...r, position: LABEL[r.position] || r.position })) };
}

export function toServer(comp) {
  return {
    id: comp.id || null,
    seen: comp.updated_at || '',
    name: titleCase(comp.name), date: comp.date, level: comp.level, comp_type: comp.comp_type,
    location: comp.location || '', opponent: comp.opponent || '', notes: comp.notes || '',
    status: comp.status || 'draft',
    details: pick(comp, DETAILS),
    ...(comp.results ? {
      results: comp.results.map((r) => ({
        student_id: r.student_id,
        club_id: Number(r._student?.club_id) || null,
        position: CODE[r.position] || r.position || '',
        points: Math.max(0, Math.round(Number(r.points) || 0)),
        personal_contribution: r.personal_contribution || '',
        ai_response: r.ai_response || '',
        details: pick(r, ROW_DETAILS),
      })),
    } : {}),
  };
}

const post = (body) => apiRequestWithRefresh(URL_HUB, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

// One save at a time, so an automatic save can never overtake "Finalise".
function send(comp) {
  const run = queue.then(async () => {
    const mine = comp.id && rows.find((r) => r.id === comp.id);
    const saved = fromServer(await post(toServer({ ...comp, updated_at: mine ? mine.updated_at : comp.updated_at })));
    rows = [saved, ...rows.filter((r) => r.id !== saved.id)];
    changed();
    return saved;
  });
  queue = run.catch(() => {});
  return run;
}

function readOld() {
  try {
    const list = JSON.parse(window.localStorage.getItem(OLD_KEY) || '[]');
    return Array.isArray(list) ? list.filter((c) => c && c.name && c.date) : [];
  } catch { return []; }
}

export const inspireHubStore = {
  subscribe(f) { listeners.add(f); return () => { listeners.delete(f); }; },
  version: () => version,

  async load() {
    const data = await apiRequestWithRefresh(URL_HUB);
    rows = data.map(fromServer);
    changed();
    return rows;
  },
  async forStudent(studentId) {
    return (await apiRequestWithRefresh(`${URL_HUB}?student=${studentId}`)).map(fromServer);
  },
  list({ status } = {}) {
    return rows
      .filter((r) => (status ? r.status === status : true))
      .sort((a, b) => new Date(b.updated_at || b.date || 0) - new Date(a.updated_at || a.date || 0));
  },
  get(id) { return rows.find((r) => r.id === id) || null; },
  saveDraft: (comp) => send(comp),
  finalize: (comp) => send({ ...comp, status: 'final' }),
  async remove(id) {
    await apiRequestWithRefresh(`/api/v1/competitions/competitions/${id}/`, { method: 'DELETE' });
    rows = rows.filter((r) => r.id !== id);
    changed();
  },

  localEvents: () => (typeof window === 'undefined' ? [] : readOld()),
  /** Copies the old browser-only events to the server. Those that fail stay in the browser. */
  async importLocal() {
    const left = [];
    let done = 0;
    const old = readOld();
    for (const c of old) {
      const twin = rows.find((r) => r.id === c.id && String(r.name).toLowerCase() === String(c.name).toLowerCase());
      const results = (c.results || []).filter((r) => Number.isInteger(r.student_id));
      try {
        if (!twin || twin.results.length === 0) await send({ ...c, id: twin ? twin.id : null, updated_at: '', results });
        done += 1;
      } catch { left.push(c); }
    }
    window.localStorage.setItem(`${OLD_KEY}:copied`, JSON.stringify(old));
    if (left.length) window.localStorage.setItem(OLD_KEY, JSON.stringify(left));
    else window.localStorage.removeItem(OLD_KEY);
    changed();
    return { done, failed: left.length };
  },

  aggregates({ year } = {}) {
    const finals = rows.filter((r) => r.status === 'final');
    const inYear = (d) => !year || (new Date(d || 0).getFullYear() === year);
    const events = finals.filter((r) => inYear(r.date));

    const housePoints = {};
    const studentTotals = {};
    const groupTotals = {};
    const recent = [];
    const monthly = Array(12).fill(0);

    events.forEach((c) => {
      const m = new Date(c.date || c.updated_at || 0).getMonth();
      monthly[m] += 1;

      // Aggregate from results
      (c.results || []).forEach((r) => {
        const pts = Number(r.points || 0);
        if (pts <= 0) return;

        // House attribution: prefer explicit house, otherwise the participant's group
        const houseId   = r.house_id || r._student?.house_id || null;
        const houseName = r.house_name || r._student?.house_name || null;
        if (houseId || houseName) {
          const key = houseId || houseName;
          housePoints[key] = housePoints[key] || { id: houseId, name: houseName || 'House', points: 0, wins: 0 };
          housePoints[key].points += pts;
          if (r.position === '1st') housePoints[key].wins += 1;
        }

        // Student
        const sid = r.student_id;
        if (sid) {
          studentTotals[sid] = studentTotals[sid] || { id: sid, name: r._student?.full_name || 'Student', points: 0, wins: 0, class_name: r._student?.class_name };
          studentTotals[sid].points += pts;
          if (r.position === '1st') studentTotals[sid].wins += 1;
        }

        // Group / Club / Team
        const gid = r.group_id || r._student?.club_id || null;
        const gname = r.group_name || r._student?.club_name || null;
        if (gid || gname) {
          const key = gid || gname;
          groupTotals[key] = groupTotals[key] || { id: gid, name: gname || 'Group', points: 0, wins: 0 };
          groupTotals[key].points += pts;
          if (r.position === '1st') groupTotals[key].wins += 1;
        }
      });

      // Recent wins: top results from each event (1st/2nd/3rd)
      (c.results || [])
        .filter((r) => ['1st', '2nd', '3rd'].includes(r.position))
        .forEach((r) => {
          recent.push({
            event: c.name, date: c.date, position: r.position,
            student: r._student?.full_name || 'Student',
            class_name: r._student?.class_name,
            comp_type: c.comp_type,
          });
        });
    });

    const sortByPoints = (a, b) => b.points - a.points || b.wins - a.wins;
    return {
      events,
      eventCount: events.length,
      participantCount: events.reduce((s, c) => s + (c.results || []).length, 0),
      reviewCount: events.reduce((s, c) => s + (c.results || []).filter((r) => r.ai_response).length, 0),
      houses: Object.values(housePoints).sort(sortByPoints),
      students: Object.values(studentTotals).sort(sortByPoints),
      groups: Object.values(groupTotals).sort(sortByPoints),
      recent: recent.sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0)).slice(0, 8),
      monthly,
    };
  },
};
