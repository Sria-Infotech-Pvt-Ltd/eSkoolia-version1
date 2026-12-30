"""
Teacher Portal — Data Scope Utilities

These functions are the single source of truth for what a teacher
is allowed to access. Every teacher portal view that touches class,
section, or student data MUST call the appropriate assert function.

Scope is driven by actual assignment records in the database — not by
role names or hardcoded logic. When a school assigns a teacher to new
classes, the scope automatically expands. When assignments are removed,
access is revoked without any developer involvement.

Three distinct scopes:

1. ATTENDANCE scope
   → derived from ClassTeacherAssignment only
   → only the section(s) a teacher is the class teacher of
   → Kavya (Art teacher, no class teacher assignment) has an empty set here

2. SUBJECT scope
   → derived from ClassSubjectAssignment
   → (class_id, section_id, subject_id) triplets
   → controls what homework and lesson plans a teacher can create
   → Priya cannot create a Maths assignment for Class 4 (she teaches Hindi there)

3. STUDENT VIEW scope
   → union of ClassTeacherAssignment + ClassSubjectAssignment
   → any class/section where the teacher has ANY role
   → used to gate all student profile and student list endpoints

All scope functions accept a `user` (users.User instance) because
ClassSubjectAssignment.teacher and ClassTeacherAssignment.teacher
are both FK to users.User, not hr.Staff.
"""

from __future__ import annotations


from django.utils import timezone
from rest_framework.exceptions import PermissionDenied


# ── Academic year helper ──────────────────────────────────────────────────────

def get_current_academic_year(school):
    """
    Returns the current AcademicYear for the given school.
    Falls back to any active year if none is marked is_current.
    Returns None if no academic year exists (new school setup).
    """
    from apps.core.models import AcademicYear

    year = AcademicYear.objects.filter(school=school, is_current=True).first()
    if year is None:
        year = AcademicYear.objects.filter(school=school, is_active=True).first()
    return year


# ── Scope 1: Attendance ───────────────────────────────────────────────────────

def get_attendance_scope(user) -> frozenset[tuple[int, int]]:
    """
    Returns frozenset of (class_id, section_id) pairs where the user
    is the assigned class teacher.

    Only class teachers can mark attendance. A subject-only teacher
    (e.g. Art teacher across all classes) gets an empty set.
    """
    from apps.academics.models import ClassTeacherAssignment

    school = getattr(user, 'school', None)
    if not school:
        return frozenset()

    year = get_current_academic_year(school)
    qs = ClassTeacherAssignment.objects.filter(
        teacher=user,
        school=school,
        active_status=True,
    )
    if year:
        qs = qs.filter(academic_year=year)

    return frozenset(
        (row['school_class_id'], row['section_id'])
        for row in qs.values('school_class_id', 'section_id')
    )


# ── Scope 2: Subject (homework, lesson plans) ─────────────────────────────────

def get_subject_scope(user) -> frozenset[tuple[int, int, int]]:
    """
    Returns frozenset of (class_id, section_id, subject_id) triplets
    from ClassSubjectAssignment.

    A teacher can only create homework or lesson plans for subject+class
    combinations they are explicitly assigned to.

    Example: Priya is assigned Hindi to Class 4-A. She can create
    Hindi homework for Class 4-A. She cannot create Maths homework
    for Class 4-A even though she teaches Maths in Class 3-B.
    """
    from apps.academics.models import ClassSubjectAssignment

    school = getattr(user, 'school', None)
    if not school:
        return frozenset()

    year = get_current_academic_year(school)
    qs = ClassSubjectAssignment.objects.filter(
        teacher=user,
        school=school,
        active_status=True,
    )
    if year:
        qs = qs.filter(academic_year=year)

    return frozenset(
        (row['school_class_id'], row['section_id'], row['subject_id'])
        for row in qs.values('school_class_id', 'section_id', 'subject_id')
    )


# ── Scope 3: Student view ─────────────────────────────────────────────────────

def get_student_view_scope(user) -> frozenset[tuple[int, int]]:
    """
    Returns frozenset of (class_id, section_id) pairs where the teacher
    has ANY assignment — either class teacher or subject teacher.

    Used to gate student list and student profile endpoints.
    A teacher cannot view students from a class they have no connection to.
    """
    from apps.academics.models import ClassSubjectAssignment, ClassTeacherAssignment
    from apps.core.models import Section

    school = getattr(user, 'school', None)
    if not school:
        return frozenset()

    year = get_current_academic_year(school)

    # Subject assignments
    subj_qs = ClassSubjectAssignment.objects.filter(
        teacher=user, school=school, active_status=True
    )
    if year:
        subj_qs = subj_qs.filter(academic_year=year)
    subject_pairs = frozenset(
        (r['school_class_id'], r['section_id'])
        for r in subj_qs.values('school_class_id', 'section_id')
    )

    # Class teacher assignments
    ct_qs = ClassTeacherAssignment.objects.filter(
        teacher=user, school=school, active_status=True
    )
    if year:
        ct_qs = ct_qs.filter(academic_year=year)
    ct_pairs = frozenset(
        (r['school_class_id'], r['section_id'])
        for r in ct_qs.values('school_class_id', 'section_id')
    )

    # A subject given to a whole class counts for each of its sections.
    whole = [class_id for class_id, section_id in subject_pairs | ct_pairs if section_id is None]
    sections = Section.objects.filter(school_class_id__in=whole).values_list('school_class_id', 'id') if whole else ()
    return subject_pairs | ct_pairs | frozenset(sections)


# ── Assert helpers (raise 403 on violation) ───────────────────────────────────

def assert_can_view_class(user, class_id: int, section_id: int) -> None:
    """
    Raises PermissionDenied if the teacher has no assignment in the
    requested class+section.

    Call this at the top of any view that accepts class_id + section_id
    as query params or path params.
    """
    scope = get_student_view_scope(user)
    if (class_id, section_id) not in scope:
        raise PermissionDenied(
            "You are not assigned to this class and section."
        )


def assert_can_mark_attendance(user, class_id: int, section_id: int) -> None:
    """
    Raises PermissionDenied if the teacher is not the class teacher
    of the requested section.

    Only class teachers can mark or edit attendance.
    """
    scope = get_attendance_scope(user)
    if (class_id, section_id) not in scope:
        raise PermissionDenied(
            "Only the class teacher of this section can mark attendance."
        )


def assert_can_create_homework(user, class_id: int, section_id: int, subject_id: int) -> None:
    """
    Raises PermissionDenied if the teacher is not assigned to teach
    this specific subject in this class+section.

    Prevents a Hindi teacher from creating Maths homework for a class
    where they only teach Hindi.

    Also used to gate lesson-plan creation — the underlying check (is this
    teacher assigned to teach this subject in this class+section?) is the
    same for both.
    """
    scope = get_subject_scope(user)
    if (class_id, section_id, subject_id) not in scope:
        raise PermissionDenied(
            "You are not assigned to teach this subject in this class and section."
        )


def build_subject_scope_q(user, class_field: str, section_field: str, subject_field: str):
    """
    Turns get_subject_scope(user) into a Django Q object over an arbitrary
    queryset's class/section/subject FK fields (possibly reached via `__`
    relation traversal, e.g. "homework__class_id_ref_id").

    Returns Q(pk__in=[]) — matches nothing — when the teacher has no subject
    assignments at all, so callers never need a separate empty-scope branch.
    """
    from django.db.models import Q

    scope = get_subject_scope(user)
    if not scope:
        return Q(pk__in=[])

    q = Q()
    for class_id, section_id, subject_id in scope:
        q |= Q(**{class_field: class_id, section_field: section_id, subject_field: subject_id})
    return q


def build_student_results(user, student_pk: int) -> dict:
    """
    Returns exam marks for one student (the Results tab on the student
    profile), gated the same way as build_student_profile: the teacher must
    have an assignment in the student's class+section.
    """
    from apps.students.models import Student
    from rest_framework.exceptions import NotFound

    school = getattr(user, 'school', None)
    try:
        student = Student.objects.select_related('current_class', 'current_section').get(
            pk=student_pk, school=school, is_active=True, is_deleted=False
        )
    except Student.DoesNotExist:
        raise NotFound("Student not found.")

    if student.current_class_id and student.current_section_id:
        assert_can_view_class(user, student.current_class_id, student.current_section_id)

    return _build_academic(student, user)


def attendance_waits(user, class_teacher_for) -> bool:
    """True while the class this teacher is class teacher of still has to be marked today."""
    from apps.attendance.to_mark import sections_to_mark

    return bool(class_teacher_for) and any(
        s['section_id'] == class_teacher_for['section_id'] and not s['marked']
        for s in sections_to_mark(user.school_id, timezone.localdate())
    )


def count_waiting(user) -> int:
    """How many things wait for this teacher: the same ones the home page shows as chips."""
    own = build_teaching_summary(user)['class_teacher_for']
    return sum(build_pending_items(user).values()) + attendance_waits(user, own)


def build_pending_items(user) -> dict:
    """
    Extra notification-chip counts for TeacherMeView.pending_items, beyond
    attendance_pending (see attendance_waits).

    homework_to_review  — handed-in work nobody has looked at yet, across every
                           homework in the teacher's subject scope. Work marked
                           Incomplete has been looked at.
    lesson_plans_pending — this teacher's own lesson plans still in Draft.
    unread_messages      — unread in-app messages addressed to this teacher.
    """
    from apps.academics.models import HomeworkSubmission, LessonPlanner
    from apps.communication.models import InAppMessage

    school = getattr(user, 'school', None)
    if not school:
        return {'homework_to_review': 0, 'lesson_plans_pending': 0, 'unread_messages': 0}

    scope_q = build_subject_scope_q(
        user,
        'homework__class_id_ref_id', 'homework__section_id_ref_id', 'homework__subject_id_ref_id',
    )
    homework_to_review = HomeworkSubmission.objects.filter(
        scope_q, homework__school=school, homework__active_status=True, complete_status='P',
    ).count()

    lesson_plans_pending = LessonPlanner.objects.filter(
        teacher=user, school=school, workflow_status=LessonPlanner.WORKFLOW_DRAFT,
    ).count()

    unread_messages = InAppMessage.objects.filter(recipient=user, is_read=False).count()

    return {
        'homework_to_review': homework_to_review,
        'lesson_plans_pending': lesson_plans_pending,
        'unread_messages': unread_messages,
    }


# ── Teaching summary (used by /teacher/me/) ───────────────────────────────────

def build_teaching_summary(user) -> dict:
    """
    Builds the full teaching summary for the /teacher/me/ response.
    Groups ClassSubjectAssignment rows by subject, with student counts
    per section. Also returns the class teacher assignment if any.

    This is the data the frontend uses to compute the view layout
    (single-subject-many-classes vs multi-subject, class-teacher card, etc.)
    """
    from apps.academics.models import ClassSubjectAssignment, ClassTeacherAssignment
    from apps.students.models import Student

    school = getattr(user, 'school', None)
    if not school:
        return {'class_teacher_for': None, 'subject_assignments': []}

    year = get_current_academic_year(school)

    # ── Class teacher assignment ──────────────────────────────────────────────
    ct_qs = ClassTeacherAssignment.objects.select_related(
        'school_class', 'section'
    ).filter(teacher=user, school=school, active_status=True)
    if year:
        ct_qs = ct_qs.filter(academic_year=year)

    ct = ct_qs.first()
    class_teacher_for = None
    if ct:
        student_count = Student.objects.filter(
            current_class=ct.school_class,
            current_section=ct.section,
            is_active=True,
            is_deleted=False,
        ).count()
        class_teacher_for = {
            'class_id': ct.school_class_id,
            'class_name': ct.school_class.name if ct.school_class else '',
            'section_id': ct.section_id,
            'section_name': ct.section.name if ct.section else '',
            'student_count': student_count,
        }

    # ── Subject assignments ───────────────────────────────────────────────────
    subj_qs = ClassSubjectAssignment.objects.select_related(
        'school_class', 'section', 'subject'
    ).filter(teacher=user, school=school, active_status=True)
    if year:
        subj_qs = subj_qs.filter(academic_year=year)
    subj_qs = subj_qs.order_by(
        'subject__name', 'school_class__numeric_order', 'section__name'
    )

    # Group by subject
    subjects: dict[int, dict] = {}
    for a in subj_qs:
        sid = a.subject_id
        if sid not in subjects:
            subjects[sid] = {
                'subject_id': sid,
                'subject_name': a.subject.name if a.subject else '',
                'total_sections': 0,
                'total_students': 0,
                'sections': [],
            }

        student_count = Student.objects.filter(
            current_class=a.school_class,
            current_section=a.section,
            is_active=True,
            is_deleted=False,
        ).count()

        subjects[sid]['sections'].append({
            'class_id': a.school_class_id,
            'class_name': a.school_class.name if a.school_class else '',
            'section_id': a.section_id,
            'section_name': a.section.name if a.section else '',
            'student_count': student_count,
        })
        subjects[sid]['total_sections'] += 1
        subjects[sid]['total_students'] += student_count

    return {
        'class_teacher_for': class_teacher_for,
        'subject_assignments': list(subjects.values()),
    }


# ── Today's periods (used by /teacher/me/) ────────────────────────────────────

def build_todays_periods(user) -> list:
    """
    Returns today's ClassRoutineSlots for the teacher, ordered by start_time.
    Each slot includes is_now=True if current server time falls within
    the period's start_time–end_time window.
    """
    from apps.academics.models import ClassRoutineSlot

    school = getattr(user, 'school', None)
    if not school:
        return []

    here = timezone.localtime()
    today_name = here.strftime('%A').lower()   # e.g. "wednesday"
    now_time   = here.time()

    year = get_current_academic_year(school)
    qs = ClassRoutineSlot.objects.select_related(
        'school_class', 'section', 'subject', 'period'
    ).filter(
        teacher=user,
        school=school,
        day=today_name,
        active_status=True,
        is_break=False,
    )
    if year:
        qs = qs.filter(academic_year=year)
    qs = qs.order_by('start_time')

    periods = []
    for slot in qs:
        is_now = False
        is_done = False
        if slot.start_time and slot.end_time:
            is_now  = slot.start_time <= now_time <= slot.end_time
            is_done = slot.end_time < now_time

        periods.append({
            'period':       slot.class_period_id,
            'period_label': slot.period.period if slot.period else '',
            'subject':      slot.subject.name if slot.subject else '',
            'class_name':   slot.school_class.name if slot.school_class else '',
            'section_name': slot.section.name if slot.section else '',
            'room':         slot.room or '',
            'from':         slot.start_time.strftime('%H:%M') if slot.start_time else '',
            'to':           slot.end_time.strftime('%H:%M') if slot.end_time else '',
            'is_now':       is_now,
            'is_done':      is_done,
        })
    return periods


# ── My Classes (used by /teacher/my-classes/) ────────────────────────────────

def build_my_classes(user) -> list:
    """
    Returns a deduplicated list of all class+section pairs assigned to the
    teacher — either as class teacher or as a subject teacher.

    Each entry includes:
      - class_id / class_name / section_id / section_name
      - is_class_teacher: True if this teacher is the class teacher of that section
      - subjects: list of subjects they teach in that section
      - student_count: live count from the students table

    Ordered by class numeric_order then section name so tabs appear in a
    sensible grade-ascending order.

    This is scope-safe by construction: it queries only the requesting user's
    own assignments. No URL param needed — no injection possible.
    """
    from apps.academics.models import ClassSubjectAssignment, ClassTeacherAssignment
    from apps.students.models import Student

    school = getattr(user, 'school', None)
    if not school:
        return []

    year = get_current_academic_year(school)

    # ── Class teacher assignments ─────────────────────────────────────────────
    ct_qs = ClassTeacherAssignment.objects.select_related(
        'school_class', 'section'
    ).filter(teacher=user, school=school, active_status=True)
    if year:
        ct_qs = ct_qs.filter(academic_year=year)

    ct_map: dict[tuple[int, int], bool] = {}
    for ct in ct_qs:
        ct_map[(ct.school_class_id, ct.section_id)] = True

    # ── Subject assignments ───────────────────────────────────────────────────
    subj_qs = ClassSubjectAssignment.objects.select_related(
        'school_class', 'section', 'subject'
    ).filter(teacher=user, school=school, active_status=True)
    if year:
        subj_qs = subj_qs.filter(academic_year=year)
    subj_qs = subj_qs.order_by(
        'school_class__numeric_order', 'section__name', 'subject__name'
    )

    # Group by (class_id, section_id)
    classes: dict[tuple[int, int], dict] = {}
    for a in subj_qs:
        key = (a.school_class_id, a.section_id)
        if key not in classes:
            classes[key] = {
                'class_id':      a.school_class_id,
                'class_name':    a.school_class.name if a.school_class else '',
                'section_id':    a.section_id,
                'section_name':  a.section.name if a.section else '',
                'is_class_teacher': key in ct_map,
                'subjects':      [],
                'student_count': 0,
            }
        classes[key]['subjects'].append(a.subject.name if a.subject else '')

    # Add class-teacher-only classes (teacher is CT but no subject assigned)
    for ct in ct_qs:
        key = (ct.school_class_id, ct.section_id)
        if key not in classes:
            classes[key] = {
                'class_id':      ct.school_class_id,
                'class_name':    ct.school_class.name if ct.school_class else '',
                'section_id':    ct.section_id,
                'section_name':  ct.section.name if ct.section else '',
                'is_class_teacher': True,
                'subjects':      [],
                'student_count': 0,
            }

    # Populate live student counts in bulk — one query per class/section pair
    for key, entry in classes.items():
        entry['student_count'] = Student.objects.filter(
            current_class_id=key[0],
            current_section_id=key[1],
            is_active=True,
            is_deleted=False,
        ).count()

    return list(classes.values())


def build_students_list(user, class_id: int, section_id: int) -> list:
    """
    Returns the full student list for a given class+section, scoped to the
    requesting teacher.

    Raises PermissionDenied (→ HTTP 403) if the teacher has no assignment
    in that class+section. This is the data-scope enforcement for Sprint 3.

    Fields returned per student:
      - id (PK), student_id (UUID), name, roll_no, admission_no, gender
      - photo_url (raw URL string from the photo field)
      - attendance_pct — (P + L) / (P + A + L + F) × 100 over last 90 days
      - avg_score — average percent of this year's marks, in the subjects this teacher may see

    Students are in the order of their roll numbers, then by name.
    """
    from datetime import timedelta
    from collections import Counter, defaultdict
    from apps.students.health import health_brief
    from apps.students.models import Student
    from apps.attendance.models import StudentAttendance
    from apps.attendance.rates import attended_percent
    from apps.exams import marks

    # ── Scope gate: 403 if not assigned ──────────────────────────────────────
    assert_can_view_class(user, class_id, section_id)

    school = getattr(user, 'school', None)
    if not school:
        return []

    students_qs = marks.in_roll_order(
        Student.objects.filter(
            school=school,
            current_class_id=class_id,
            current_section_id=section_id,
            is_active=True,
            is_deleted=False,
        )
    )

    if not students_qs:
        return []

    # Bulk attendance query — single DB hit for all students
    since = timezone.localdate() - timedelta(days=90)
    student_pks = [s.pk for s in students_qs]
    days: dict = defaultdict(Counter)
    for student_id, kind in StudentAttendance.objects.filter(
        student_id__in=student_pks,
        school=school,
        attendance_date__gte=since,
        attendance_type__in=['P', 'A', 'L', 'F'],
    ).values_list('student_id', 'attendance_type'):
        days[student_id][kind] += 1
    pct_map = {sid: attended_percent(n['P'], n['L'], n['F'], n['A']) for sid, n in days.items()}
    scores = marks.average_percents(
        school.id, class_id, student_pks, academic_year=get_current_academic_year(school),
        subject_ids=_subjects_seen(user, class_id, section_id))

    students = []
    for s in students_qs:
        full_name = f"{s.first_name} {s.last_name}".strip()
        students.append({
            'id':             s.pk,
            'student_id':     str(s.student_id),
            'name':           full_name,
            'roll_no':        s.roll_no or '',
            'admission_no':   s.admission_no or '',
            'gender':         s.gender or '',
            'photo_url':      s.photo or None,
            'attendance_pct': pct_map.get(s.pk),
            'avg_score':      scores.get(s.pk),
            'health':         health_brief(s),
        })

    return students


# ── Student profile (used by /teacher/students/<pk>/) ────────────────────────

def _subjects_seen(user, class_id, section_id):
    """None for the class teacher, who sees every subject; the ids of the subjects taught for anyone else."""
    if (class_id, section_id) in get_attendance_scope(user):
        return None
    return {subject for (one_class, one_section, subject) in get_subject_scope(user) if (one_class, one_section) == (class_id, section_id)}


def may_manage_logins(user) -> bool:
    return user.has_permission_code("access_control.user_role.manage")


def build_student_profile(user, student_pk: int) -> dict:
    """
    Returns the full permission-scoped student profile for the teacher portal.

    Steps:
    1. Fetch the student — 404 if not found or deleted.
    2. Assert the teacher has at least one assignment in the student's class+section
       (assert_can_view_class raises 403 if not).
    3. Build each part the teacher may see. Teaching the class is what opens the profile; no
       permission has to be ticked for it.

    Data sections:
      overview      — name, DOB, gender, guardian. Never the address or identity numbers
      medical       — everything the onboarding form has on the student's health, and visits to the sick bay
      academic      — marks: every subject for the class teacher, their own for a subject teacher
      attendance    — last 90 days
      behaviour     — only when something was recorded
      homework      — this student's homework
      communication — the messages between this teacher and the parent
      credentials   — only for someone who manages logins
      notes         — the teacher's own notes; the page keeps them with their sticky notes
    """
    from apps.students.health import medical_card
    from apps.students.models import Student
    from rest_framework.exceptions import NotFound

    # ── 1. Fetch student ──────────────────────────────────────────────────────
    school = getattr(user, 'school', None)
    try:
        student = Student.objects.select_related(
            'current_class', 'current_section', 'guardian'
        ).get(pk=student_pk, school=school, is_active=True, is_deleted=False)
    except Student.DoesNotExist:
        raise NotFound("Student not found.")

    # ── 2. Data-scope gate ────────────────────────────────────────────────────
    if student.current_class_id and student.current_section_id:
        assert_can_view_class(user, student.current_class_id, student.current_section_id)

    # ── 4. Build base overview data (always) ──────────────────────────────────
    guardian = student.guardian
    overview = {
        'id':             student.pk,
        'student_id':     str(student.student_id),
        'name':           f"{student.first_name} {student.last_name}".strip(),
        'roll_no':        student.roll_no or '',
        'admission_no':   student.admission_no or '',
        'gender':         student.gender or '',
        'photo_url':      student.photo or None,
        'date_of_birth':  student.date_of_birth.isoformat() if student.date_of_birth else None,
        'blood_group':    student.blood_group or '',
        'phone':          student.phone or '',
        'email':          student.email or '',
        'class_name':     student.current_class.name if student.current_class else '',
        'section_name':   student.current_section.name if student.current_section else '',
        'class_id':       student.current_class_id,
        'section_id':     student.current_section_id,
        'guardian_name':  guardian.full_name if guardian else '',
        'guardian_phone': guardian.phone if guardian else '',
        'guardian_relation': guardian.relation if guardian else '',
    }

    profile: dict = {
        'overview':      overview,
        'academic':      _build_academic(student, user),
        'attendance':    _build_attendance(student),
        'behaviour':     _build_behaviour(student),
        'homework':      _build_homework(student),
        'communication': _build_communication(user, student),
        'medical':       medical_card(student),
        'notes':         None,
    }
    if not profile['behaviour']['records']:
        profile['behaviour'] = None
    shown = {'behaviour': bool(profile['behaviour']), 'credentials': may_manage_logins(user)}
    tabs = ('overview', 'medical', 'academic', 'attendance', 'behaviour', 'homework', 'communication', 'credentials', 'notes')
    profile['sections_available'] = [tab for tab in tabs if shown.get(tab, True)]
    return profile


def build_student_credentials(user, student_pk: int) -> dict:
    """
    Returns portal account info for the student and their guardian.
    Scope: a teacher of the class who also manages logins.
    """
    from apps.students.models import Student
    from rest_framework.exceptions import NotFound

    if not may_manage_logins(user):
        raise PermissionDenied("The office manages the logins.")

    school = getattr(user, 'school', None)
    try:
        student = Student.objects.select_related(
            'user', 'guardian', 'guardian__user',
        ).get(pk=student_pk, school=school, is_active=True, is_deleted=False)
    except Student.DoesNotExist:
        raise NotFound("Student not found.")

    if student.current_class_id and student.current_section_id:
        assert_can_view_class(user, student.current_class_id, student.current_section_id)

    def _account_info(u):
        if not u:
            return {'has_account': False}
        return {
            'has_account':  True,
            'id':           u.id,
            'username':     u.username,
            'is_active':    u.is_active and u.access_status,
            'last_login':   u.last_login.isoformat() if u.last_login else None,
            'date_joined':  u.date_joined.isoformat() if u.date_joined else None,
        }

    guardian = student.guardian
    parent = {
        'guardian_name':     guardian.full_name if guardian else None,
        'guardian_relation': guardian.relation if guardian else None,
        **_account_info(guardian.user if guardian else None),
    }

    return {
        'student': _account_info(student.user),
        'parent':  parent,
    }


def _build_academic(student, user) -> dict:
    """The student's marks in the subjects this teacher may see, published or not, and whether the report card is open to them."""
    from apps.core.models import Subject
    from apps.exams.marks import results_of
    from apps.exams.report_card import teacher_may_open

    rows, seen = results_of(student, published_only=False), _subjects_seen(user, student.current_class_id, student.current_section_id)
    if seen is not None:
        names = set(Subject.objects.filter(pk__in=seen).values_list('name', flat=True))
        rows = [row for row in rows if row['subject'] in names]
    return {'marks': rows, 'report_card': teacher_may_open(user, student)}


def _build_attendance(student) -> dict:
    """
    Returns last 90 days of attendance records for the student.
    Also returns summary counts for the period.
    """
    from datetime import timedelta
    from apps.attendance.models import StudentAttendance
    from apps.attendance.rates import attended_percent

    since = timezone.localdate() - timedelta(days=90)

    records_qs = StudentAttendance.objects.filter(
        student=student,
        school=student.school,
        attendance_date__gte=since,
    ).order_by('-attendance_date')

    STATUS_LABELS = {
        'P': 'Present',
        'A': 'Absent',
        'L': 'Late',
        'F': 'Half Day',
        'H': 'Holiday',
    }

    records = []
    counts = {'P': 0, 'A': 0, 'L': 0, 'F': 0, 'H': 0}
    for rec in records_qs:
        t = rec.attendance_type
        counts[t] = counts.get(t, 0) + 1
        records.append({
            'date':   rec.attendance_date.isoformat(),
            'status': t,
            'label':  STATUS_LABELS.get(t, t),
            'notes':  rec.notes or '',
        })

    attendance_pct = attended_percent(counts['P'], counts['L'], counts['F'], counts['A'])

    return {
        'records':        records,
        'summary': {
            'present':        counts['P'],
            'absent':         counts['A'],
            'late':           counts['L'],
            'half_day':       counts['F'],
            'holiday':        counts['H'],
            'attendance_pct': attendance_pct,
        },
    }


def _build_behaviour(student) -> dict:
    """
    Returns all behaviour incident assignments for the student.
    Positive points = commendations; negative = incidents.
    """
    from apps.behaviour.models import AssignedIncident

    incidents_qs = AssignedIncident.objects.select_related(
        'incident', 'assigned_by'
    ).filter(
        student=student,
        school=student.school,
    ).order_by('-created_at')

    records = []
    total_points = 0
    for ai in incidents_qs:
        records.append({
            'title':       ai.incident.title if ai.incident else '',
            'point':       ai.point,
            'description': ai.incident.description if ai.incident else '',
            'assigned_by': (
                f"{ai.assigned_by.first_name} {ai.assigned_by.last_name}".strip()
                if ai.assigned_by else ''
            ),
            'date': timezone.localtime(ai.created_at).date().isoformat(),
        })
        total_points += ai.point

    return {
        'records':      records,
        'total_points': total_points,
    }


def _build_homework(student) -> list:
    """
    Returns this student's HomeworkSubmission history, newest first —
    every homework the student has a recorded submission against,
    regardless of which teacher assigned it (a Hindi teacher can see a
    Maths submission's grading here, same as the admin-facing profile
    would — this is read-only history, not a scope boundary; the scope
    boundary is build_student_profile's own assert_can_view_class call
    higher up, which already gates the whole profile).
    """
    from apps.academics.models import HomeworkSubmission

    submissions_qs = HomeworkSubmission.objects.select_related(
        'homework', 'homework__subject_id_ref',
    ).filter(student=student).order_by('-homework__homework_date', '-created_at')

    records = []
    for sub in submissions_qs:
        hw = sub.homework
        records.append({
            'homework_id':     hw.id if hw else None,
            'subject':         hw.subject_id_ref.name if (hw and hw.subject_id_ref) else '',
            'description':     hw.description if hw else '',
            'homework_date':   hw.homework_date.isoformat() if hw else None,
            'submission_date': hw.submission_date.isoformat() if hw else None,
            'marks':           float(sub.marks) if sub.marks is not None else None,
            'complete_status': sub.complete_status,
            'note':            sub.note,
        })
    return records


def _build_communication(user, student) -> list:
    """
    Returns the in-app message thread between the requesting teacher and
    this student's guardian, newest first. Empty if the guardian has no
    portal account (nothing to message) — not an error, just nothing yet.
    """
    from django.db.models import Q
    from apps.communication.models import InAppMessage

    guardian = student.guardian
    if not guardian or not guardian.user_id:
        return []

    messages_qs = InAppMessage.objects.select_related('sender', 'recipient').filter(
        Q(sender=user, recipient=guardian.user) | Q(sender=guardian.user, recipient=user)
    ).order_by('-created_at')[:50]

    records = []
    for m in messages_qs:
        records.append({
            'id':         m.id,
            'from_me':    m.sender_id == user.id,
            'subject':    m.subject,
            'body':       m.body,
            'is_read':    m.is_read,
            'created_at': m.created_at.isoformat(),
        })
    return records


# ── Weekly timetable (used by /teacher/timetable/) ────────────────────────────

ORDERED_DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

def build_weekly_timetable(user) -> dict:
    """
    Returns the teacher's full weekly timetable grouped by day, plus KPIs.

    When the school has a ClassPeriod grid configured (apps.core.models.ClassPeriod,
    period_type='class' — the same grid that drives exam routines and lesson
    planning), every day is built from that full grid: each period is labelled
    'teaching' (this teacher has a class then), 'break', or 'free' (a real working
    period the teacher has nothing scheduled in) — not just whichever slots
    happen to have a ClassRoutineSlot row. free_periods in the KPIs used to be
    hardcoded to 0 regardless of the teacher's actual schedule; it's now a real
    count.

    Falls back to the old slots-only behaviour (has_period_grid: False in the
    response) when the school hasn't configured a period grid — there, "free"
    periods genuinely can't be known, so none are synthesized.
    """
    from datetime import datetime, timedelta
    from apps.academics.models import ClassRoutineSlot
    from apps.core.models import ClassPeriod

    school = getattr(user, 'school', None)
    if not school:
        return {'days': [], 'kpis': {}, 'week_of': '', 'has_period_grid': False}

    here      = timezone.localtime()
    today     = here.date()
    today_day = today.strftime('%A').lower()
    now_time  = here.time()

    # Start of current Mon–Sat week
    day_idx    = ORDERED_DAYS.index(today_day) if today_day in ORDERED_DAYS else 0
    week_start = today - timedelta(days=day_idx)
    week_of    = week_start.strftime('%Y-%m-%d')

    year = get_current_academic_year(school)
    qs = ClassRoutineSlot.objects.select_related(
        'school_class', 'section', 'subject', 'period'
    ).filter(
        teacher=user,
        school=school,
        active_status=True,
    )
    if year:
        qs = qs.filter(academic_year=year)

    # A teacher can only be in one place at a time, so (day, start_time) is an
    # unambiguous key even across different classes/subjects.
    slot_map: dict = {}
    for slot in qs:
        if slot.day in ORDERED_DAYS and slot.start_time:
            slot_map[(slot.day, slot.start_time)] = slot

    def _teaching_entry(slot) -> dict:
        is_now = is_done = False
        if slot.day == today_day and slot.start_time and slot.end_time:
            is_now  = slot.start_time <= now_time <= slot.end_time
            is_done = slot.end_time < now_time
        return {
            'period':       slot.class_period_id,
            'period_label': slot.period.period if slot.period else '',
            'subject':      slot.subject.name if slot.subject else '',
            'class_name':   slot.school_class.name if slot.school_class else '',
            'section_name': slot.section.name if slot.section else '',
            'room':         slot.room or '',
            'from':         slot.start_time.strftime('%H:%M') if slot.start_time else '',
            'to':           slot.end_time.strftime('%H:%M') if slot.end_time else '',
            'status':       'break' if slot.is_break else 'teaching',
            'is_break':     slot.is_break,
            'is_free':      False,
            'is_now':       is_now,
            'is_done':      is_done,
        }

    def _grid_entry(day: str, p, status: str) -> dict:
        is_now  = day == today_day and p.start_time <= now_time <= p.end_time
        is_done = day == today_day and p.end_time < now_time
        return {
            'period':       p.id,
            'period_label': p.period,
            'subject':      '',
            'class_name':   '',
            'section_name': '',
            'room':         '',
            'from':         p.start_time.strftime('%H:%M'),
            'to':           p.end_time.strftime('%H:%M'),
            'status':       status,
            'is_break':     status == 'break',
            'is_free':      status == 'free',
            'is_now':       is_now,
            'is_done':      is_done,
        }

    period_grid = list(
        ClassPeriod.objects.filter(school=school, period_type='class').order_by('start_time')
    )

    days_map: dict[str, list] = {d: [] for d in ORDERED_DAYS}
    total_teaching = 0
    free_periods   = 0
    sections_taught: set = set()

    if period_grid:
        matched_keys: set = set()
        for day in ORDERED_DAYS:
            for p in period_grid:
                key = (day, p.start_time)
                slot = slot_map.get(key)
                if slot:
                    matched_keys.add(key)
                    entry = _teaching_entry(slot)
                    if not slot.is_break:
                        total_teaching += 1
                        sections_taught.add((slot.school_class_id, slot.section_id))
                elif p.is_break:
                    entry = _grid_entry(day, p, 'break')
                else:
                    entry = _grid_entry(day, p, 'free')
                    free_periods += 1
                days_map[day].append(entry)

        # Safety net: a ClassRoutineSlot whose start_time doesn't exactly match
        # any configured ClassPeriod (off-grid scheduling, or the grid changed
        # after the slot was created) would otherwise silently vanish instead
        # of just not being labelled — surface it rather than lose it.
        for key, slot in slot_map.items():
            if key in matched_keys:
                continue
            day = key[0]
            days_map[day].append(_teaching_entry(slot))
            if not slot.is_break:
                total_teaching += 1
                sections_taught.add((slot.school_class_id, slot.section_id))
        for day in ORDERED_DAYS:
            days_map[day].sort(key=lambda e: e['from'])
    else:
        # No period grid — only what we actually know about (real slots).
        for (day, _start), slot in slot_map.items():
            entry = _teaching_entry(slot)
            days_map[day].append(entry)
            if not slot.is_break:
                total_teaching += 1
                sections_taught.add((slot.school_class_id, slot.section_id))
        for day in ORDERED_DAYS:
            days_map[day].sort(key=lambda e: e['from'])

    days_out = [
        {
            'day':       d.capitalize(),
            'day_key':   d,
            'is_today':  d == today_day,
            'periods':   days_map[d],
        }
        for d in ORDERED_DAYS
    ]

    kpis = {
        'total_periods':    total_teaching,
        'free_periods':     free_periods,
        'sections_taught':  len(sections_taught),
        'teaching_days':    sum(1 for d in days_out if any(p['status'] == 'teaching' for p in d['periods'])),
    }

    return {'days': days_out, 'kpis': kpis, 'week_of': week_of, 'has_period_grid': bool(period_grid)}
