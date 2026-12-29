import { csvText } from "@/lib/csv";
import { marksSheet, readMarksCsv } from "@/lib/marks-csv";

const pupil = (id: number, admission_no: string, roll_no: string, first_name: string) => ({ student_record_id: id, admission_no, roll_no, first_name, last_name: "Test" });
const pupils = [pupil(1, "A1", "7", "Asha"), pupil(2, "A2", "7", "Ravi"), pupil(3, "A3", "9", "Noor")];
const columns = [{ id: 11, exam_title: "Theory", exam_mark: "80.00" }, { id: 12, exam_title: "Oral", exam_mark: "20.00" }];

test("an exported sheet reads back exactly, and an empty mark stays empty", () => {
  const file = "\ufeff" + csvText(marksSheet(pupils, columns, { 1: { 11: "71.5", 12: "" }, 2: {} }, { 3: true }));
  expect(file).not.toMatch(/,0\b/);
  const read = readMarksCsv(file, pupils, columns);
  expect(read).toEqual({ marks: { 1: { 11: "71.5" } }, absent: { 1: false, 3: true }, problems: [], students: 2 });
});

test("a roll number two students share finds neither", () => {
  const read = readMarksCsv("roll_no,Theory\n7,50\n9,60", pupils, columns);
  expect(read.marks).toEqual({ 3: { 11: "60" } });
  expect(read.problems).toEqual(["Row 2: no single student matches 7."]);
});

test("marks that are not possible are listed, never changed", () => {
  const read = readMarksCsv("admission_no;Theory;Oral\nA1;-5;12\nA2;81;x", pupils, columns);
  expect(read.marks).toEqual({ 1: { 12: "12" } });
  expect(read.problems).toHaveLength(3);
});

test("a file without the needed columns says what is missing", () => {
  expect(() => readMarksCsv("name,Theory\nAsha,5", pupils, columns)).toThrow(/admission_no or roll_no/);
  expect(() => readMarksCsv("roll_no,Maths\n9,5", pupils, columns)).toThrow(/Theory or Oral/);
});
