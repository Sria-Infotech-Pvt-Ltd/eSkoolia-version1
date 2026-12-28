"""Who may see a notice. `inform_to` holds role ids; older rows may hold words such as "parent"."""


def notice_is_for(notice, role_ids, portal):
    targets = {str(item).strip().lower() for item in (notice.inform_to or [])}
    return not targets or portal in targets or not targets.isdisjoint({str(pk) for pk in role_ids})
