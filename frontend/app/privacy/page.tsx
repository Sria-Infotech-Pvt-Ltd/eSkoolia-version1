import type { Metadata } from "next";
import { PolicyPage } from "@/components/public/PolicyPage";

export const metadata: Metadata = { title: "Privacy" };

export default function PrivacyPage() {
  return (
    <PolicyPage
      title="Privacy"
      updated="30 December 2026"
      intro="Your school uses this system to run its daily work. This page says what is kept about students, parents and staff, why, and who can see it. The school decides what is entered here and is responsible for it."
      sections={[
        { title: "What is kept", points: [
          "Students: name, date of birth, class, photo, address, health notes, identity numbers and documents given at admission, attendance, homework, marks, fees, transport and library records.",
          "Parents and guardians: name, phone number, email, address, occupation, and messages exchanged with the school.",
          "Staff: contact details, qualifications, documents, attendance, leave, salary structure and bank details.",
          "Every sign-in: the time, the network address and the type of browser, so misuse of an account can be noticed.",
        ] },
        { title: "Why it is kept", points: [
          "To admit and teach students, and to keep the records the law asks of a school.",
          "To collect fees and give receipts.",
          "To tell parents about attendance, results, health, transport and events.",
          "To keep children and staff safe.",
        ] },
        { title: "Who can see it", points: [
          "A parent sees only their own children. A teacher sees the classes they teach. Office staff see what their role allows, as set by the school.",
          "One school can never see another school's records.",
          "Emails and text messages go out through the mail and SMS companies the school has chosen. They receive the phone number or email address and the message.",
          "If the school switches on AI help, the text needed to answer is sent to the AI company it has chosen.",
          "Records are not sold and are not used for advertising.",
        ] },
        { title: "Children's information", text: ["Parents or guardians give their children's details to the school at admission and sign its consent form. If you want to change or withdraw that consent, please speak to the school office. Some records must be kept by law even then."] },
        { title: "How it is protected", points: [
          "Everyone signs in with their own username and password. Passwords are stored in a form nobody can read, not even the school.",
          "Documents and photos open only for people who are allowed to see them.",
          "Changes to fees, marks and permissions are recorded with the name of the person who made them.",
          "Please never share your password, and sign out when you use someone else's phone or computer.",
        ] },
        { title: "On your device", text: ["Your browser keeps you signed in and remembers a few display choices. This is removed when you sign out. There are no advertising or tracking cookies."] },
        { title: "How long it is kept", text: ["The school keeps records for as long as a student or staff member is with it, and afterwards for as long as the law or its own rules require."] },
        { title: "Your rights", text: ["You can ask the school to show you the information it holds about you or your child, to correct a mistake, or to delete what it no longer needs. You can also complain to the school if you think information was used wrongly. The school answers these requests."] },
      ]}
    />
  );
}
