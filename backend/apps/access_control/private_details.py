"""Who may see a person's address, identity numbers, bank details and papers.

Seeing that someone is at the school (name, class, phone for emergencies) and seeing where they live are two
different permissions. A school gives the second one per role on Roles & Permissions.
"""
import json

STUDENT_PRIVATE = "student_info.private_details.view"
STAFF_PRIVATE = "human_resource.private_details.view"


class PrivateDetailsMixin:
    """
    Put first in a serializer's bases. Without `private_code` the `private_fields` leave the server empty, and
    `private_hidden: true` tells the page to say so. Such a person can still save the rest of the record: what
    they could not see is kept as it is, never overwritten with the blanks they were shown.
    """

    private_code = ""
    private_fields: tuple = ()

    def _may_see_private(self, instance=None) -> bool:
        request = self.context.get("request")
        user = getattr(request, "user", None)
        if user is None:  # not answering a person: a job or a command
            return True
        if not hasattr(user, "has_permission_code"):
            return False
        own = instance is not None and getattr(instance, "user_id", None) == user.pk
        return own or user.has_permission_code(self.private_code)

    def hide_private(self, instance, data):
        """Last step of `to_representation`. A serializer that adds private values itself calls it once more."""
        if getattr(self, "_reading_all", False) or self._may_see_private(instance):
            return data
        for name in self.private_fields:
            if data.get(name):
                data[name] = [] if isinstance(data[name], list) else ""
        # HR keeps extra answers in one bag; the same names are private there.
        if isinstance(data.get("custom_field"), dict):
            data["custom_field"] = {k: v for k, v in data["custom_field"].items() if k not in self.private_fields}
        data["private_hidden"] = True
        return data

    def to_representation(self, instance):
        return self.hide_private(instance, super().to_representation(instance))

    def _keep_hidden(self, data):
        self._reading_all = True
        try:
            stored = self.to_representation(self.instance)
        finally:
            self._reading_all = False
        data = data.copy()
        for name in self.private_fields:
            if name in data:
                if stored.get(name) is None:
                    data.pop(name)
                else:
                    data[name] = stored[name]
        bag = data.get("custom_field")
        if bag:
            answers = json.loads(bag) if isinstance(bag, str) else dict(bag)
            answers.update({k: v for k, v in (stored.get("custom_field") or {}).items() if k in self.private_fields})
            data["custom_field"] = json.dumps(answers) if isinstance(bag, str) else answers
        return data

    def to_internal_value(self, data):
        if getattr(self.instance, "pk", None) and not self._may_see_private(self.instance):
            data = self._keep_hidden(data)
            if self.parent is None:
                self.initial_data = data  # some checks read what was sent, not what was cleaned
        return super().to_internal_value(data)


def without_private(user, code, rows, names):
    """Blank `names` in rows made by hand (exports), for someone without `code`."""
    if not user.has_permission_code(code):
        for row in rows:
            row.update({name: "" for name in names if name in row})
    return rows
