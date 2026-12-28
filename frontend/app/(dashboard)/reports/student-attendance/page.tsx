import { redirect } from "next/navigation";

// One attendance report only: the shared report screen has working filters and export.
export default function Page() {
  redirect("/reports/students/attendance");
}
