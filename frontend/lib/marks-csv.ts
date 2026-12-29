/** Filling a marks sheet in a spreadsheet: what is exported is exactly what can be read back. */

export interface MarksCsvStudent {
  student_record_id: number;
  admission_no: string;
  roll_no: string;
  first_name: string;
  last_name: string;
}

export interface MarksCsvColumn {
  id: number;
  exam_title: string;
  exam_mark: string;
}

type Marks = Record<number, Record<number, string>>;

const ABSENT = "AB";

export function marksSheet(students: MarksCsvStudent[], columns: MarksCsvColumn[], marks: Marks, absent: Record<number, boolean>): string[][] {
  const lines = [["admission_no", "roll_no", "student", ...columns.map((c) => c.exam_title)]];
  students.forEach((s) => {
    const id = s.student_record_id;
    lines.push([
      s.admission_no, s.roll_no, `${s.first_name} ${s.last_name}`.trim(),
      ...columns.map((c) => (absent[id] ? ABSENT : marks[id]?.[c.id] ?? "")),
    ]);
  });
  return lines;
}

function cellsOf(line: string, separator: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === separator) { cells.push(cell); cell = ""; }
    else cell += ch;
  }
  return [...cells, cell].map((c) => c.trim().replace(/^'(?=[=+\-@])/, "")); // the export guards such text with a '
}

/** Only what belongs to exactly one student may find them. */
function finder(students: MarksCsvStudent[], key: "admission_no" | "roll_no") {
  const found = new Map<string, MarksCsvStudent | null>();
  students.forEach((s) => {
    const value = (s[key] || "").trim().toLowerCase();
    if (value) found.set(value, found.has(value) ? null : s);
  });
  return (value = "") => found.get(value.trim().toLowerCase()) ?? undefined;
}

/** Reads a filled file. Nothing is guessed: every row or mark that cannot be used is listed in `problems`. */
export function readMarksCsv(text: string, students: MarksCsvStudent[], columns: MarksCsvColumn[]) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.replace(/[,;"\s]/g, ""));
  if (lines.length < 2) throw new Error("The file has no students in it.");
  const separator = lines[0].includes(",") ? "," : ";";
  const header = cellsOf(lines[0], separator).map((cell) => cell.toLowerCase());
  const at = { admission: header.indexOf("admission_no"), roll: header.indexOf("roll_no") };
  if (at.admission < 0 && at.roll < 0) throw new Error("The file needs an admission_no or roll_no column. Export the sheet first and fill in that file.");
  const used = columns.map((c) => ({ ...c, index: header.indexOf(c.exam_title.trim().toLowerCase()) })).filter((c) => c.index >= 0);
  if (!used.length) throw new Error(`The file needs a column named ${columns.map((c) => c.exam_title).join(" or ")}.`);

  const byAdmission = finder(students, "admission_no");
  const byRoll = finder(students, "roll_no");
  const marks: Marks = {};
  const absent: Record<number, boolean> = {};
  const problems: string[] = [];
  lines.slice(1).forEach((line, index) => {
    const cells = cellsOf(line, separator);
    const student = (at.admission >= 0 && cells[at.admission] ? byAdmission(cells[at.admission]) : byRoll(cells[at.roll]));
    if (!student) {
      problems.push(`Row ${index + 2}: no single student matches ${cells[at.admission] || cells[at.roll] || "an empty number"}.`);
      return;
    }
    const id = student.student_record_id;
    if (used.some((c) => /^(ab|abs|absent)$/i.test(cells[c.index] ?? ""))) {
      absent[id] = true;
      return;
    }
    used.forEach((c) => {
      const typed = cells[c.index] ?? "";
      if (!typed) return;
      if (!/^\d+(\.\d+)?$/.test(typed) || Number(typed) > Number(c.exam_mark)) {
        problems.push(`Row ${index + 2}: ${student.first_name}'s ${c.exam_title} "${typed}" is not a mark from 0 to ${Number(c.exam_mark)}.`);
        return;
      }
      absent[id] = false;
      marks[id] = { ...marks[id], [c.id]: typed };
    });
  });
  return { marks, absent, problems, students: new Set([...Object.keys(marks), ...Object.keys(absent)]).size };
}
