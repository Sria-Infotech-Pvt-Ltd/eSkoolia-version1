import type { Metadata } from "next";
import { PolicyPage } from "@/components/public/PolicyPage";

export const metadata: Metadata = { title: "Terms of use" };

export default function TermsPage() {
  return (
    <PolicyPage
      title="Terms of use"
      updated="30 December 2026"
      intro="These are the rules for using this system. By signing in you agree to follow them, together with your school's own rules."
      sections={[
        { title: "Your account", points: [
          "The school gives you your account. It is for you alone.",
          "Keep your password secret and change it if you think someone else knows it.",
          "Tell the school office straight away if you see something in your account that you did not do.",
          "The school may switch off an account when a student or staff member leaves, or when these rules are broken.",
        ] },
        { title: "Please do not", points: [
          "Open, copy or share records of other people unless your work at the school needs it.",
          "Enter details you know are wrong, or use someone else's account.",
          "Send rude, threatening or advertising messages.",
          "Upload files that carry viruses or that you have no right to share.",
          "Try to get around the limits of your role.",
        ] },
        { title: "Fees and payments", text: ["Amounts, due dates, late charges and refunds are set by the school. A cheque, bank transfer or online payment counts once the school has confirmed it. If an amount looks wrong, please contact the accounts office with your receipt number."] },
        { title: "Marks and reports", text: ["Results shown here are the ones the school has published. The printed and signed report card is the official one."] },
        { title: "AI help", text: ["Where the system offers AI suggestions, they are only suggestions and can be wrong. A person at the school makes every decision."] },
        { title: "When the system is not available", text: ["The system may be closed for a short time for repairs or updates. For anything urgent about a child, always phone the school."] },
        { title: "Changes", text: ["These rules may change. The date at the top shows the newest version."] },
      ]}
    />
  );
}
