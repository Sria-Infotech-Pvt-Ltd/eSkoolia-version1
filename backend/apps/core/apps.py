from django.apps import AppConfig


class CoreConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.core"

    def ready(self):
        # config/__init__.py loads the Celery app only inside a worker, so the web server is left with
        # Celery's empty default app: no broker address, and every task it queues is lost. Give that app
        # the project's settings. This only notes where they are; it does not import the worker code.
        from celery import current_app

        if current_app.main == "default":
            current_app.config_from_object("django.conf:settings", namespace="CELERY")
