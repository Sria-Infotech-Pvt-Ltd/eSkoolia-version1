import { redirect } from "next/navigation";

/** Students who left are now on the Leaving school page, with the steps and "Bring back". */
export default function DisabledStudentsPage() {
  redirect("/students/leaving");
}
