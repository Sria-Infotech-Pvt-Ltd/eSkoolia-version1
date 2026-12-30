import { jsPDF } from "jspdf";
import { drawPdfHeader, loadPrintBranding } from "@/lib/document-branding";
import { formatDate } from "@/lib/exam-days";
import type { ExamRoomSeats, SeatPlanSetting } from "@/types/exams";

const LEFT = 15, WIDTH = 180, LINE = 7.5, END = 283;

/** One list per room, each starting on a new page, to put up at the door. */
export async function downloadDoorLists(rooms: ExamRoomSeats[], { exam, day, setting }: { exam: string; day: string; setting?: SeatPlanSetting }) {
  const branding = await loadPrintBranding();
  const doc = new jsPDF({ format: "a4", orientation: "portrait" });
  const rolls = setting?.roll_no !== false;
  const columns = rolls ? [["Seat", 0], ["Roll no.", 18], ["Name", 42], ["Class", 108], ["Paper", 138]] as const : [["Seat", 0], ["Name", 18], ["Class", 108], ["Paper", 138]] as const;

  for (const [index, room] of rooms.entries()) {
    if (index) doc.addPage();
    let y = 16;
    if (setting?.school_name !== false) y = (await drawPdfHeader(doc, branding, { x: LEFT, y: 10, width: WIDTH, maxHeight: 46 })) + 9;
    doc.setTextColor(0, 0, 0);
    doc.setFont("helvetica", "bold").setFontSize(17).text(room.room ? `Room ${room.room}` : room.papers.join(", "), LEFT, y);
    doc.setFont("helvetica", "normal").setFontSize(10.5);
    doc.text(`${exam}${setting?.academic_year_label !== false && branding.academicYear ? `, ${branding.academicYear}` : ""}`, LEFT + WIDTH, y, { align: "right" });
    y += 6.5;
    doc.text(`${formatDate(day)}, ${room.start} to ${room.end}`, LEFT, y);
    doc.text(`Invigilator: ${room.invigilators.join(", ") || "____________________"}`, LEFT + WIDTH, y, { align: "right" });
    y += 9;

    const heading = () => {
      doc.setFillColor(240, 240, 246).rect(LEFT, y - 5, WIDTH, LINE, "F");
      doc.setFont("helvetica", "bold").setFontSize(10);
      columns.forEach(([words, x]) => doc.text(words, LEFT + 2 + x, y));
      doc.setFont("helvetica", "normal");
      y += LINE;
    };
    heading();
    for (const seat of room.seats) {
      if (y > END) { doc.addPage(); y = 18; heading(); }
      const values: Record<string, string> = { Seat: String(seat.seat), "Roll no.": seat.roll_no || "-", Name: seat.name, Class: seat.class_name, Paper: seat.subject };
      columns.forEach(([words, x], n) => doc.text(doc.splitTextToSize(values[words], (columns[n + 1]?.[1] ?? WIDTH - 2) - x - 2)[0] ?? "", LEFT + 2 + x, y));
      doc.setDrawColor(225, 225, 235).line(LEFT, y + 2.5, LEFT + WIDTH, y + 2.5);
      y += LINE;
    }
  }
  doc.save(`Door_Lists_${exam.replace(/[^\w-]+/g, "_")}_${day}.pdf`);
}
