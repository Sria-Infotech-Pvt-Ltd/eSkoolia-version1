import { jsPDF } from "jspdf";
import { mediaPath } from "@/components/shared/AuthImage";
import { apiRequestWithRefreshResponse } from "@/lib/api-auth";
import { blobToDataUrl, drawPdfHeader, fitWithin, getImageNaturalSize, loadPrintBranding, type PrintBranding } from "@/lib/document-branding";
import type { StudentReportResponse } from "@/types/exams";

const TEMPLATES: Record<string, string> = {
  cbse: "CBSE Style", icse: "ICSE Style", cambridge: "Cambridge Style", ib: "IB Style", ssc: "SSC", other: "Other Style",
};
const LEFT = 20, RIGHT = 190, BOTTOM = 280;

export async function photoForPdf(src: string | null, width: number, height: number) {
  if (!src) return null;
  try {
    const path = mediaPath(src);
    const data = path ? await blobToDataUrl(await (await apiRequestWithRefreshResponse(path, { silent401: true })).blob()) : src;
    return { data, size: fitWithin(await getImageNaturalSize(data), width, height) };
  } catch {
    return null; // a missing picture must not stop the report card
  }
}

const SIGN = 280;

async function drawReportCard(doc: jsPDF, branding: PrintBranding, report: StudentReportResponse, names: { exam: string; place: string }) {
  const { card, student, search_info: about } = report;
  const photo = await photoForPdf(card.photo, 30, 36);
  const middle = doc.internal.pageSize.width / 2;

  let y = (await drawPdfHeader(doc, branding, { x: LEFT, y: 12, width: RIGHT - LEFT, maxHeight: 46 })) + 8;
  const room = (height: number) => {
    if (y + height > BOTTOM) { doc.addPage(); y = 20; }
  };
  doc.setTextColor(0, 0, 0);
  doc.setFontSize(14);
  doc.setFont("helvetica", "bold");
  doc.text("Report Card", middle, y, { align: "center" });
  doc.setFontSize(9);
  doc.setFont("helvetica", "normal");
  const subtitle = [branding.academicYear && `Academic Year ${branding.academicYear}`, TEMPLATES[card.template]].filter(Boolean).join("  |  ");
  if (subtitle) doc.text(subtitle, middle, (y += 6), { align: "center" });
  y += 5;
  doc.setLineWidth(0.5);
  doc.line(LEFT, y, RIGHT, y);

  if (photo) doc.addImage(photo.data, RIGHT - photo.size.width, y + 5, photo.size.width, photo.size.height);
  const photoEnd = photo ? y + 5 + photo.size.height : 0;
  doc.setFontSize(11);
  y += 10;
  const place = about.class_name && about.section_name ? `${about.class_name}-${about.section_name}` : names.place;
  for (const [label, value] of [["Examination:", about.exam_name || names.exam], ["Student Name:", student.name], ["Roll No:", student.roll_no], ["Admission No:", student.admission_no], ["Class/Section:", place]]) {
    doc.setFont("helvetica", "bold");
    doc.text(label, LEFT, y);
    doc.setFont("helvetica", "normal");
    const lines = doc.splitTextToSize(value || "N/A", photo ? 85 : 120) as string[];
    doc.text(lines, 65, y);
    y += 8 + (lines.length - 1) * 5;
  }
  y = Math.max(y, photoEnd) + 4;

  const cols = [LEFT, 90, 120, 145, 170];
  doc.setFontSize(10);
  doc.setFont("helvetica", "bold");
  ["Subject", "Marks", "Grade", "GPA", "Status"].forEach((head, i) => doc.text(head, cols[i], y));
  doc.line(LEFT, y + 2, RIGHT, y + 2);
  y += 9;
  doc.setFont("helvetica", "normal");
  for (const subject of report.subjects) {
    const name = doc.splitTextToSize(subject.subject_name, 66) as string[];
    doc.setFontSize(9);
    const remark = card.comments && subject.remarks ? (doc.splitTextToSize(subject.remarks, RIGHT - LEFT - 6) as string[]) : [];
    doc.setFontSize(10);
    room(name.length * 5 + remark.length * 4.2);
    doc.text(name, cols[0], y);
    doc.text(subject.is_absent ? "-" : subject.total_marks, cols[1], y);
    doc.text(subject.grade || "-", cols[2], y);
    doc.text(subject.gpa, cols[3], y);
    doc.text(subject.is_absent ? "Absent" : "Present", cols[4], y);
    y += name.length * 5;
    if (remark.length) {
      doc.setFontSize(9);
      doc.setTextColor(90, 90, 90);
      doc.text(remark, LEFT + 4, y);
      doc.setTextColor(0, 0, 0);
      doc.setFontSize(10);
      y += remark.length * 4.2;
    }
    y += 3;
  }
  room(16);
  doc.line(LEFT, y - 2, RIGHT, y - 2);
  y += 6;
  doc.setFont("helvetica", "bold");
  doc.text(`Grand Total: ${report.grand_total}`, LEFT, y);
  doc.text(`Average GPA: ${report.average_gpa}`, 110, y);
  y += 10;

  const say = (title: string, text: string | false | null | undefined) => {
    if (!text) return;
    const lines = doc.splitTextToSize(text, RIGHT - LEFT) as string[];
    room(6 + lines.length * 5);
    doc.setFont("helvetica", "bold");
    doc.text(title, LEFT, y);
    doc.setFont("helvetica", "normal");
    doc.text(lines, LEFT, y + 5.5);
    y += 10 + lines.length * 5;
  };
  say("Attendance", card.attendance && `${card.attendance.attended} of ${card.attendance.days} days (${card.attendance.percent}%)`);
  say("Co-scholastic activities", card.activities?.join(", "));
  say("Overall performance", card.notes);
  say("Scope for improvement", card.improvement?.join("; "));

  // The signatures stand at the foot of the page; only a card that reaches down there needs a second one.
  if (y > SIGN - 4) doc.addPage();
  y = SIGN;
  doc.setLineWidth(0.2);
  [["Class Teacher", LEFT], ["Principal", 85], ["Parent", 150]].forEach(([who, x]) => {
    doc.line(Number(x), y, Number(x) + 40, y);
    doc.text(String(who), Number(x) + 20, y + 5, { align: "center" });
  });
}

/** The printed report card of one exam, with the parts chosen in Report Card Setup. */
export async function downloadReportCardPdf(report: StudentReportResponse, names: { exam: string; place: string }): Promise<void> {
  const doc = new jsPDF({ format: "a4", orientation: "portrait" });
  await drawReportCard(doc, await loadPrintBranding(), report, names);
  doc.save(`Report_Card_${report.student.admission_no || report.student.id}.pdf`);
}

/** A whole class in one file, each child starting on a new page. */
export async function downloadClassReportCards(reports: StudentReportResponse[], names: { exam: string; place: string }): Promise<void> {
  const doc = new jsPDF({ format: "a4", orientation: "portrait" });
  const branding = await loadPrintBranding();
  for (let index = 0; index < reports.length; index += 1) {
    if (index) doc.addPage();
    await drawReportCard(doc, branding, reports[index], names);
  }
  doc.save(`Report_Cards_${names.place.replace(/[^\w-]+/g, "_")}.pdf`);
}
