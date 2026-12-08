# Backend — Campus Lost and Found

Django + Django REST Framework, with MongoDB Atlas as the database (via `django-mongodb-backend`).

**Already set up?** Skip to [Already configured: pulling the latest changes](#already-configured-pulling-the-latest-changes).
**First time on this machine?** Start with [First-time setup](#first-time-setup-windows--powershell).

## Deploy with Render and Cloudflare Pages

After tests pass on `main`, GitHub Actions requests a Render deploy for the
tested commit and uploads the Vite build to Cloudflare Pages. Check Render's
Events tab for the backend result. The hook confirms that Render accepted the request.

1. Create a Render Python web service connected to this repo's `main` branch.
   Set **Root Directory** to `backend` and turn off **Auto-Deploy**.

   | Render setting | Value |
   |---|---|
   | Build Command | `pip install -r requirements.txt && python manage.py collectstatic --noinput` |
   | Start Command | `python manage.py migrate --noinput && gunicorn config.wsgi:application --bind 0.0.0.0:$PORT` |
   | Python version environment variable | `PYTHON_VERSION=3.13.5` |

   Set `MONGODB_URI`, a production `DJANGO_SECRET_KEY`, and `DJANGO_DEBUG=false`
   in Render. Allow the Render service to connect in MongoDB Atlas Network Access.
   Set these environment variables on the Render service:

   | Variable | Value |
   |---|---|
   | `ALLOWED_HOSTS` | `capstone-project-lwov.onrender.com,lostandfound-770.pages.dev` |
   | `CORS_ALLOWED_ORIGINS` | `https://lostandfound-770.pages.dev` |
   | `DJANGO_USE_X_FORWARDED_HOST` | `true` |
   | `RATE_LIMIT_REDIS_URL` | Shared Redis URL for password-reset and AI request limits across workers. Without it, limits apply per process. |

   Configure SMTP using the [password reset setup guide](FORGOT_PASSWORD_SETUP.md) to enable reset emails in production.

2. Use the existing Cloudflare Pages project with production branch `main`.
   The workflow bundles the Pages Function with the frontend. It forwards Django
   requests to Render while the browser uses the Pages origin for session cookies.
   If the project has a Cloudflare Git integration, disable its automatic builds
   so GitHub Actions handles deployments.

3. In GitHub, open **Settings → Secrets and variables → Actions**.

   | Type | Name | Value |
   |---|---|---|
   | Secret | `RENDER_DEPLOY_HOOK_URL` | Deploy hook URL from the Render service settings |
   | Secret | `CLOUDFLARE_API_TOKEN` | Cloudflare API token with Account → Cloudflare Pages → Edit |
   | Secret | `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID |
   | Variable | `CLOUDFLARE_PAGES_PROJECT` | Pages project name |

   Keep the existing `MONGODB_URI` and `DJANGO_SECRET_KEY` GitHub secrets configured for CI.

4. If using Google sign-in, add
   `https://lostandfound-770.pages.dev/accounts/google/login/callback/`
   to the OAuth client's authorized redirect URIs.

5. After GitHub Actions finishes and the Render deploy is live, open
   `https://lostandfound-770.pages.dev/api/auth/csrf/` and confirm it returns JSON.
   Sign in from the Pages site and verify that `/api/auth/user/` returns HTTP 200.

## Already configured: pulling the latest changes

If you already have a `venv` folder and a working `.env` in `backend`, run these each time you pull new code:

```powershell
cd C:\path\to\capstone-project
git pull
cd backend
.\venv\Scripts\Activate.ps1
pip install -r requirements.txt
python manage.py migrate
python manage.py runserver
```

- `pip install -r requirements.txt` installs any packages a teammate added. If nothing changed, it finishes in a few seconds.
- `python manage.py migrate` applies any database changes a teammate made to the models. If there are none, it says "No migrations to apply."
- You do **not** need to recreate the venv or `.env`. Only redo those if you move to a new computer, delete the `venv` folder, or get a new database password.

If something breaks after pulling, check the [Troubleshooting](#troubleshooting) table at the bottom.

## First-time setup (Windows / PowerShell)

### 1. Install Python

Install **Python 3.12 or newer** from [python.org](https://www.python.org/downloads/).
On the first installer screen, **check "Add python.exe to PATH."** Then close and reopen your terminal and check:

```powershell
py --version
```

### 2. Get the code

```powershell
cd C:\path\to\capstone-project
git pull
cd backend
```

### 3. Create and activate a virtual environment

```powershell
py -m venv venv
.\venv\Scripts\Activate.ps1
```

You should see `(venv)` at the start of your prompt. **Activate it every time you open a new terminal to work on the backend.**

If you get an error saying running scripts is disabled, run this once and try again:

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

### 4. Install the dependencies

```powershell
pip install -r requirements.txt
```

### 5. Create your `.env` file

Ask Chris for your own MongoDB database username and password (each teammate gets their own).
In the `backend` folder, create a file named exactly `.env` containing:

```
MONGODB_URI=mongodb+srv://YOUR_USERNAME:YOUR_PASSWORD@cluster0.e9ga7jk.mongodb.net/
```

- No spaces around `=`, no quotes, no `< >` brackets.
- If you use Notepad, choose **Save as type: All Files**, or it will save as `.env.txt`.
- **Never commit this file.** It is listed in `.gitignore`. If it ever gets pushed, tell the team right away so the password can be changed.

### 6. Run the server

```powershell
python manage.py migrate
python manage.py runserver
```

Open <http://127.0.0.1:8000/api/lost-items/>. If you see the lost items list,
you're connected.

> `http://127.0.0.1:8000/` on its own shows "Page not found." That's expected — the API lives under `/api/`.

## Everyday workflow

```powershell
cd backend
.\venv\Scripts\Activate.ps1
python manage.py runserver
```

- **Installed a new package?** Run `pip freeze > requirements.txt` and commit it so everyone gets it.
- **Pulled changes that added packages?** Run `pip install -r requirements.txt`.
- **Changed a model?** Run `python manage.py makemigrations` then `python manage.py migrate`, and commit the new migration files.

## Useful URLs

| URL | What it is |
|---|---|
| <http://127.0.0.1:8000/api/lost-items/> | Lost Items API (lost reports only) |
| <http://127.0.0.1:8000/api/inventory/> | Found items API |
| <http://127.0.0.1:8000/admin/> | Django admin (create a login with `python manage.py createsuperuser`) |

## Notes for writing code

MongoDB IDs are strings like `6ae7dd8e3d6b9d44a750106a`, not numbers. Every serializer needs:

```python
id = serializers.CharField(read_only=True)
```

Otherwise the API crashes with `int() argument must be ... not 'ObjectId'`.

## Troubleshooting

| Error | Fix |
|---|---|
| `'py'` or `'python'` is not recognized | Python isn't installed or isn't on PATH — reinstall with "Add to PATH" checked, then reopen the terminal |
| `No module named django` | Your venv isn't active — run `.\venv\Scripts\Activate.ps1` |
| `KeyError: 'MONGODB_URI'` | `.env` is missing, misnamed (`.env.txt`), or not in the `backend` folder |
| `bad auth : authentication failed` | Username or password in `.env` is wrong |
| Timeout / `ServerSelectionTimeoutError` | Your IP isn't allowed in Atlas — ask Chris to check Network Access |
