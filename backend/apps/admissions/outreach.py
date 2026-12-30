"""Writes the next message to a family that asked about admission, from the enquiry itself."""
from django.utils import timezone

from apps.core.smart_text import pick
from apps.settings.branding import school_identity

FORMAL = {
    "new": ("Thank you for your enquiry about {seat}. We would be glad to show you the school and answer your questions.",
            "We have received your enquiry about {seat}. May we know a suitable time to call you?"),
    "contacted": ("It was good to speak with you about {seat}. We invite you to visit the school and meet the teachers.",
                  "Following our conversation about {seat}, we would be happy to welcome you for a school visit."),
    "visited": ("Thank you for visiting us. {Seat} can be confirmed once the admission form and documents are submitted.",
                "It was a pleasure to meet you at the school. Please let us know if you would like to go ahead with {seat}."),
    "documents": ("To complete the admission for {seat}, please send us the remaining documents at your convenience.",
                  "The admission for {seat} is nearly complete. Only a few documents are still needed."),
    "enrolled": ("We are delighted to welcome {child} to the school. The class teacher will be in touch with you.",
                 "The admission of {child} is complete. Thank you for choosing our school."),
    "declined": ("Thank you for considering our school. Should your plans change, we would be glad to hear from you.",
                 "We respect your decision and wish {child} every success. You are always welcome to contact us again."),
}
FRIENDLY = {
    "new": ("Thanks for asking about {seat}! When would be a good time for a quick call?",
            "We saw your enquiry about {seat} and would love to help. Would you like to come and see the school?"),
    "contacted": ("Lovely talking to you about {seat}! Shall we fix a day for you to visit?",
                  "Just checking in about {seat}. Come over, bring {child} along and have a look around!"),
    "visited": ("It was great having you at the school! Shall we go ahead with {seat}?",
                "Hope you and {child} enjoyed the visit! Tell us if you have any questions before you decide."),
    "documents": ("Almost there! Just a few documents left for {seat}. A phone photo is fine to start with.",
                  "One last step for {seat}: could you send us the remaining documents?"),
    "enrolled": ("Welcome to the school family! We can't wait to see {child} in class.",
                 "It's official: {child} is one of us now! See you soon."),
    "declined": ("Thanks for letting us know. Our door is always open, and all the best to {child}!",
                 "No problem at all! If anything changes, just send us a message."),
}


def write_messages(inquiry, turn=0):
    """(formal, friendly). Each next `turn` words them differently."""
    stage = inquiry.status if inquiry.status in FORMAL else "new"
    if stage in ("contacted", "visited") and inquiry.documents_status in ("requested", "partial"):
        stage = "documents"
    child = inquiry.child_name.strip() or "your child"
    grade = inquiry.school_class.name if inquiry.school_class_id else inquiry.class_name.strip()
    seat = f"{child}'s admission" + (f" to {grade}" if grade else "")
    words = {"child": child, "seat": seat, "Seat": seat[0].upper() + seat[1:]}
    school, parent = school_identity(inquiry.school), inquiry.full_name.strip()
    phone = f" You can reach us on {school['phone']}." if school["phone"] else ""
    when = inquiry.next_follow_up_date
    call = f" We will call you on {when.day} {when:%B}." if when and when >= timezone.localdate() and stage in ("new", "contacted", "visited") else ""
    formal = pick(FORMAL[stage], inquiry.pk, stage, turn=turn).format(**words)
    friendly = pick(FRIENDLY[stage], inquiry.pk, stage, turn=turn).format(**words)
    return (
        f"Dear {parent or 'Parent'},\n{formal}{call}{phone}\nRegards,\n{school['name']}",
        f"Hi {parent.split()[0] if parent else 'there'}! {friendly}{call} - {school['name']}",
    )
