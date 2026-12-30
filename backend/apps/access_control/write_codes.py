"""The Add / Edit / Delete codes that go with each ".view" code.

permission_classes.write_code_for() turns "fees.fees_group.view" into ".add", ".edit" or
".delete" when a page is asked to save something, so every feature that can be changed
needs those codes here. Library and Transport list their own codes in seed_permissions.
"""

WRITE_ACTIONS = {
    "academics": {
        "add_homework": "add edit delete",
        "assign_class_teacher": "add edit",
        "core_setup": "add edit delete",
        "assign_subject": "add edit",
        "homework_list": "add edit delete",
        "lesson": "add edit delete",
        "lesson_planner": "add edit delete",
        "topic": "add edit delete",
        "upload_content": "add edit delete",
    },
    "accounts": {
        "bank_accounts": "add edit delete",
        "chart_of_accounts": "add edit delete",
        "fund_transfer": "add edit delete",
        "ledger_entries": "add edit delete",
    },
    "behaviour": {
        "assigned_incident": "add edit delete",
        "assigned_incident_comment": "add edit delete",
        "incident": "add edit delete",
        "record_setting": "edit",
    },
    "examination": {
        "add_marks": "add edit delete",
        "admit_card": "add",
        "exam_attendance": "add",
        "exam_schedule": "add edit delete",
        "exam_setup": "add edit delete",
        "exam_type": "add edit delete",
        "marks_register": "add",
        "online_exam": "add edit delete",
        "result_publish": "add edit delete",
        "seat_plan": "add",
    },
    "fees": {
        "fees_carry_forward": "add",
        "fees_collection": "add edit delete",
        "fees_due": "add",
        "fees_group": "add edit delete",
        "fees_master": "add edit delete",
        "fees_type": "add edit delete",
    },
    "human_resource": {
        "apply_leave": "add edit delete",
        "approval_chain": "add edit delete",
        "departments": "add edit delete",
        "designations": "add edit delete",
        "leave_define": "add edit delete",
        "leave_type": "add edit delete",
        "payroll": "add edit delete",
        "staff": "add edit delete",
        "staff_attendance": "add edit delete",
    },
    "inventory": {
        "item": "add edit delete",
        "item_category": "add edit delete",
        "item_issue": "add edit delete",
        "item_receive": "add edit delete",
        "item_sell": "add edit delete",
        "item_store": "add edit delete",
        "supplier": "add edit delete",
    },
    "settings": {
        "attendance_rules": "add edit delete",
        "document_branding": "add edit",
        "documents": "add edit delete",
        "holidays": "add edit delete",
        "leave_policy": "add edit delete",
        "school_info": "add edit",
        "smtp": "add edit delete",
    },
    "student_info": {
        "add_student": "add edit delete",
        "delete_student_record": "add edit delete",
        "multi_class_student": "add edit delete",
        "sick_bay": "add edit delete",
        "student_attendance": "add edit delete",
        "student_category": "add edit delete",
        "student_group": "add edit delete",
        "student_list": "add edit delete",
        "student_promote": "add edit delete",
        "subject_wise_attendance": "add",
    },
    "utilities": {
        "communication": "add edit delete",
    },
}

# Used by the server but never listed in the catalogue, so nobody could be given them.
EXTRA_PERMISSIONS = [
    ("student_info.sick_bay.view", "Sick Bay", "student_info"),
    ("student_info.private_details.view", "See Student Addresses, ID Numbers and Papers", "student_info"),
    ("human_resource.private_details.view", "See Staff Addresses, ID Numbers and Bank Details", "human_resource"),
    ("utilities.communication.view", "Communication", "utilities"),
    ("admin_section.campaign.view", "Campaign", "admin_section"),
    ("admin_section.campaign.add", "Campaign Add", "admin_section"),
    ("admin_section.campaign.edit", "Campaign Edit", "admin_section"),
    ("admin_section.campaign.delete", "Campaign Delete", "admin_section"),
]


def write_permissions():
    """(code, name, module) for every write code."""
    rows = list(EXTRA_PERMISSIONS)
    for module, features in WRITE_ACTIONS.items():
        for feature, actions in features.items():
            title = feature.replace("_", " ").title()
            rows += [(f"{module}.{feature}.{action}", f"{title} {action.title()}", module) for action in actions.split()]
    return rows
