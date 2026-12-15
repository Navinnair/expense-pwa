# Expenses

Simple installable web app (PWA) for recording expenses by category, with a monthly report. Data lives in your own Google Sheet.

Live: https://navinnair.github.io/expense-pwa/

## Setup (about 15 min, once)

### 1. Google Sheet backend
1. Create a new Google Sheet (any name).
2. **Extensions → Apps Script**. Delete the sample code, paste all of [`apps-script/Code.gs`](apps-script/Code.gs), save.
3. **Project Settings (gear) → Script Properties → Add property**: name `TOKEN`, value = a long random password you make up.
4. **Deploy → New deployment** → type **Web app**:
   - Execute as: **Me**
   - Who has access: **Anyone**
   - Click Deploy, allow the permissions, copy the **Web app URL** (ends in `/exec`).

The `Categories`, `Expenses` and `Todos` tabs are created automatically on first use.

### 2. App
1. Open the live URL on your phone or computer.
2. Paste the Web app URL and your token → **Save & test** → "✓ Connected".
3. Install: Chrome menu → **Install app** / **Add to Home screen** (iPhone Safari: Share → Add to Home Screen).

URL and token are stored only in that browser. Enter them once on each device.

## Updating the backend
After editing `Code.gs`: **Deploy → Manage deployments → Edit (pencil) → Version: New version → Deploy**. The URL stays the same.

## Security
Anyone with both the Web app URL **and** the token can read or change your expenses. Keep the token private. Never commit it.

## Local development
```
python3 -m http.server 8080
```
Open http://localhost:8080.
