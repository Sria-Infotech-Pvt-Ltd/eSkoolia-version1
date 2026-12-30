import { jsPDF } from "jspdf";
import { drawPdfHeader, loadPrintBranding, type PrintBranding } from "@/lib/document-branding";
import { formatDay, formatHour } from "@/lib/exam-days";
import { photoForPdf } from "@/lib/report-card-pdf";
import type { AdmitCardSetting, ExamPaperDay } from "@/types/exams";

export interface AdmitCardStudent {
  name: string; admission_no: string; roll_no: string; class_name: string; photo: string | null; guardian_name: string;
}
export type AdmitCardChoices = Omit<AdmitCardSetting, "id" | "admit_layout" | "student_download" | "parent_download" | "student_notification" | "parent_notification">;

const LEFT = 16, RIGHT = 194, FOOT = 136;

/** One card: who the child is, and every day of the exam. */
async function drawCard(doc: jsPDF, card: { student: AdmitCardStudent; exam: string; papers: ExamPaperDay[]; setting: AdmitCardChoices; branding: PrintBranding }) {
  const { student, exam, papers, setting, branding } = card;
  const middle = doc.internal.pageSize.width / 2;
  doc.setDrawColor(0);
  doc.setLineWidth(0.6);
  doc.rect(10, 8, 190, 132);
  const school = setting.school_address ? branding.school : { ...branding.school, address: "" };
  let y = await drawPdfHeader(doc, { ...branding, school }, { x: 14, y: 11, width: 182, maxHeight: 22 });
  y = Math.max(y, 24) + 3;
  doc.setTextColor(0, 0, 0);
  doc.setLineWidth(0.3);
  doc.line(10, y, 200, y);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.text(setting.admit_sub_title || "ADMIT CARD", middle, (y += 7), { align: "center" });

  const top = y + 4;
  if (setting.student_photo) {
    const photo = await photoForPdf(student.photo, 24, 28);
    if (photo) doc.addImage(photo.data, RIGHT - photo.size.width, top, photo.size.width, photo.size.height);
    else {
      doc.rect(RIGHT - 24, top, 24, 28);
      doc.setFontSize(8);
      doc.setFont("helvetica", "normal");
      doc.text("Photo", RIGHT - 12, top + 15, { align: "center" });
    }
  }
  const facts = [
    [setting.exam_name, "Examination", exam], [setting.student_name, "Student", student.name], [setting.admission_no, "Admission no.", student.admission_no],
    [setting.class_section, "Class", student.class_name], [true, "Roll no.", student.roll_no], [setting.guardian_name, "Parent", student.guardian_name],
    [setting.academic_year_label, "Academic year", branding.academicYear],
  ].filter(([shown, , value]) => shown && value) as [boolean, string, string][];
  doc.setFontSize(9.5);
  facts.forEach(([, label, value], index) => {
    const x = LEFT + (index % 2) * 76, line = top + 5 + Math.floor(index / 2) * 7;
    doc.setFont("helvetica", "bold");
    doc.text(`${label}:`, x, line);
    doc.setFont("helvetica", "normal");
    doc.text((doc.splitTextToSize(value, 46) as string[])[0], x + 28, line);
  });
  y = Math.max(top + 5 + Math.ceil(facts.length / 2) * 7, setting.student_photo ? top + 34 : 0);

  // The days, in two columns when one is not enough
  const wide = papers.length <= 7, perColumn = wide ? papers.length : Math.ceil(papers.length / 2);
  const step = Math.min(5.6, (FOOT - 20 - y) / Math.max(perColumn + 1, 1));
  const columns = wide ? [LEFT] : [LEFT, 107];
  const at = wide ? [0, 34, 78, 150] : [0, 21, 44, 74];
  doc.setFontSize(wide ? 9 : 7.5);
  columns.forEach((x, column) => {
    doc.setFont("helvetica", "bold");
    ["Day", "Time", "Subject", "Room"].forEach((head, index) => doc.text(head, x + at[index], y));
    doc.line(x, y + 1.3, wide ? RIGHT : x + 87, y + 1.3);
    doc.setFont("helvetica", "normal");
    papers.slice(column * perColumn, (column + 1) * perColumn).forEach((paper, index) => {
      const line = y + (index + 1) * step;
      const time = wide ? `${formatHour(paper.start_time)} to ${formatHour(paper.end_time)}` : `${paper.start_time}-${paper.end_time}`;
      const cells = [formatDay(paper.date), time, paper.subject, paper.room || "-"];
      const widths = wide ? [32, 42, 70, 26] : [20, 22, 29, 13];
      cells.forEach((cell, place) => doc.text((doc.splitTextToSize(cell, widths[place]) as string[])[0], x + at[place], line));
    });
  });
  if (setting.description) {
    doc.setFontSize(8);
    doc.setFont("helvetica", "italic");
    doc.text((doc.splitTextToSize(setting.description, 176) as string[]).slice(0, 2), LEFT, FOOT - 13);
  }
  doc.setFontSize(9);
  doc.setFont("helvetica", "normal");
  if (setting.principal_signature) {
    doc.line(LEFT, FOOT - 2, LEFT + 42, FOOT - 2);
    doc.text("Principal", LEFT + 21, FOOT + 2, { align: "center" });
  }
  if (setting.class_teacher_signature) {
    doc.line(RIGHT - 42, FOOT - 2, RIGHT, FOOT - 2);
    doc.text("Class teacher", RIGHT - 21, FOOT + 2, { align: "center" });
  }
}

/** One page per student, for the office and for the parent. */
export async function downloadAdmitCards(students: AdmitCardStudent[], about: { exam: string; papers: ExamPaperDay[]; setting: AdmitCardChoices; file: string }): Promise<void> {
  const branding = await loadPrintBranding();
  const doc = new jsPDF({ format: "a5", orientation: "landscape" });
  for (let index = 0; index < students.length; index += 1) {
    if (index) doc.addPage();
    await drawCard(doc, { ...about, student: students[index], branding });
  }
  doc.save(`${about.file.replace(/[^\w-]+/g, "_")}.pdf`);
}
