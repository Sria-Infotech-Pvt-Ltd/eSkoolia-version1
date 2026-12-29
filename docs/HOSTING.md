# Hosting eSkoolia

For the person putting this version on a server. Works for a new server and for updating the existing one.

## What the server needs
- Python 3.11, Node.js 20, PostgreSQL 15, Redis 7, nginx (or similar) with an https certificate.
- Linux packages: `libcairo2-dev pkg-config python3-dev libpango1.0-dev libgdk-pixbuf2.0-dev libffi-dev shared-mime-info`

https is required: the camera for QR scanning works only on a secure page.

## Before updating a server that is already in use
1. Back up the database: `pg_dump "$DATABASE_URL" -Fc -f eskoolia-before-update.dump`
2. Copy the `backend/media` folder somewhere safe. It holds uploaded photos and documents.
3. Try the update on a copy of the database first.

## 1. Settings
Create `backend/.env` (never commit it):

| Name | Value |
|---|---|
| `DJANGO_SETTINGS_MODULE` | `config.settings.production` |
| `DJANGO_SECRET_KEY` | A long random value. **Required.** Without it the app uses a publicly known key and anyone could forge a login. |
| `DJANGO_ALLOWED_HOSTS` | The site's host names, separated by commas |
| `DATABASE_URL` | `postgresql://user:password@host:5432/name`. **Required.** Without it the app quietly uses a local SQLite file. |
| `REDIS_URL` | `redis://127.0.0.1:6379/0` |
| `SETTINGS_FIELD_ENCRYPTION_KEY` | Protects the email and SMS passwords schools save. Keep the same key for good. |
| `EMAIL_HOST_USER`, `EMAIL_HOST_PASSWORD` | Mailbox used when a school has not set its own |

Make the two keys:

    python -c "import secrets; print(secrets.token_urlsafe(60))"
    python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"

`manage.py` uses the development settings unless told otherwise, so also set this in the shell before every command below:

    export DJANGO_SETTINGS_MODULE=config.settings.production

If the site is not on `eskoolia.com`, add its address to `CORS_ALLOWED_ORIGIN_REGEXES` in `backend/config/settings/production.py`.

## 2. Backend

    cd backend
    python3.11 -m venv venv && . venv/bin/activate
    pip install -r requirements/prod.txt
    python manage.py check --deploy --fail-level ERROR
    python manage.py migrate
    python manage.py seed_permissions
    python manage.py collectstatic --noinput

New server only: `python manage.py createsuperuser`

Then, once for each school (use its school code):

    python manage.py seed_default_roles --school-code CODE
    python manage.py merge_parents --school-code CODE

`merge_parents` only lists parents entered twice. Read the list, then add `--fix` to join them.

Then check the fees for all schools:

    python manage.py audit_fees

It should say "Every rupee matches." If not, read what it lists, then run it with `--fix`.

## 3. Programs to keep running (from `backend`)

| Program | Command |
|---|---|
| Web server | `daphne -b 127.0.0.1 -p 8000 config.asgi:application` |
| Background jobs | `celery -A config worker -l info -Q celery,default,admissions` |
| Daily jobs | `celery -A config beat -l info` (only one copy) |

Without the last two, scheduled messages, reminders and reported absences do not work.
Run one web server process: live chat messages are kept in its memory and do not reach a second one.
Daily jobs run on Indian time (Asia/Kolkata).

## 4. Website
These are read while building, so set them first in `frontend/.env.production`:

    BACKEND_URL=http://127.0.0.1:8000
    NEXT_PUBLIC_API_BASE_URL=https://your-site
    NEXT_PUBLIC_USE_MOCK=false

    cd frontend
    npm ci
    npm run lint -- --quiet
    npm run build
    npm start          # port 3000, keep it running

## 5. nginx
- `/api/`, `/media/`, `/admin/` and `/ws/` go to `127.0.0.1:8000`; `/static/` serves `backend/staticfiles`; everything else goes to `127.0.0.1:3000`.
- Send `Host` and `X-Forwarded-Proto https`. Without the second one the backend redirects forever.
- `/ws/` also needs the `Upgrade` and `Connection` headers.
- Never serve the `backend/media` folder directly. Django checks who may open each file.
- Allow uploads of up to 50 MB (`client_max_body_size 50m`).

## 6. Check after going live
1. Sign in as admin, a teacher and a parent. Everyone has to sign in again after this update.
2. Open a student's photo or document.
3. Settings > Email & SMS: send a test email.
4. Take a small fee payment on a test student, reverse it, and run `audit_fees` again.
5. Schedule a broadcast for two minutes ahead and see it arrive.

## If something goes wrong
Stop the programs, restore the database (`pg_restore --clean -d "$DATABASE_URL" eskoolia-before-update.dump`), go back to the earlier commit and start again.
