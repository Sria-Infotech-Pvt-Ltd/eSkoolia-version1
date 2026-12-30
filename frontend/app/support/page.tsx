import type { Metadata } from "next";
import { PolicyPage } from "@/components/public/PolicyPage";

export const metadata: Metadata = { title: "Support" };

export default function SupportPage() {
  return (
    <PolicyPage
      title="Help with signing in"
      intro="Most sign-in problems are solved in a minute. If these steps do not help, the school office can reset your password."
      sections={[
        { title: "Your username", points: [
          "Parents: usually the mobile number you gave the school.",
          "Teachers and staff: usually your school email address.",
        ] },
        { title: "You forgot your password", points: [
          "On the sign-in page choose \"Forgot password?\" and enter the email address the school has for you.",
          "You will get a 6-digit code by email. Enter it and choose a new password.",
          "No email after five minutes? Look in the spam folder, or ask the office whether they have your right email address.",
        ] },
        { title: "The page says your account is blocked", text: ["The school has switched the account off. Only the school office can switch it on again."] },
        { title: "You do not see your child", text: ["Your child may be linked to the other parent's number. Ask the office to connect your child to your login."] },
      ]}
    />
  );
}
