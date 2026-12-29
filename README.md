# Elevate Realty Backend

FastAPI, Python, and MongoDB backend for Elevate Realty.

## Start locally

```powershell
py -m pip install -r requirements.txt
Copy-Item .env.example .env
py -m uvicorn src.app:app --reload --host 0.0.0.0 --port 5000
```

Set `MONGODB_URI`, `JWT_ACCESS_SECRET`, and `JWT_REFRESH_SECRET`. In production, startup fails if any of these required settings are missing. Use different, randomly generated JWT secrets in production. For local development, start MongoDB locally or use an Atlas connection string. The server seeds the eight supported Hyderabad localities; it does not seed properties or historical market data. `DATABASE_URL` remains supported as a legacy alias.

## Commands

- `py -m uvicorn src.app:app --reload --host 0.0.0.0 --port 5000` - development server
- `py -m compileall -q src` - syntax check
- `py -m pytest -q` - run tests

## API base

- Health: `GET /api/health`
- Swagger: `GET /api/docs`
- Properties: `/api/properties`
- Leads: `/api/leads` and `/api/admin/leads`
- Forecast: `/api/forecast`
- Localities: `/api/localities`
- Infrastructure: `/api/infrastructure`
- Reports: `/api/reports`
- Dashboard: `/api/admin/dashboard`

## Forecast data requirement

Public forecasts are intentionally disabled until both are available:

1. At least eight verified quarterly locality observations for the requested property type.
2. A verified city-wide growth percentage supplied through `VERIFIED_CITY_GROWTH_PERCENT`.

The API returns `422 Insufficient verified data` when these inputs are unavailable. Infrastructure uplift only includes `VERIFIED` events and fades after opening over three years. Annual growth is capped at 25% as a model safeguard, and no appreciation is guaranteed.

## External integrations

Cloudinary, SMTP, WhatsApp, Google Sheets, CRM, analytics, Turnstile, and AI providers are optional. Configure their environment variables in `.env`. Incomplete integrations log or return a clear disabled status rather than pretending to send data.

## Render deployment

1. Create a Python web service connected to this repository.
2. Build command: `pip install -r requirements.txt`
3. Start command: `uvicorn src.app:app --host 0.0.0.0 --port $PORT`
4. Add `MONGODB_URI`, distinct randomly generated `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` values, `FRONTEND_URL`, and optional integration variables in Render's Environment settings. Do not upload `.env`.
5. Set the health-check path to `/api/health`.
6. Configure Atlas network access to allow Render's outbound IP addresses. If the Render service does not have static outbound IPs, use a suitable Atlas network-access strategy and understand its security implications; do not leave broad access enabled unnecessarily.

## MongoDB Atlas setup

1. Create a database user with the `readWrite` role on the `elevate_realty` database; do not use an Atlas account or project-owner credential as the application user.
2. Add the application's outbound IP addresses under Atlas **Network Access**. Local development also needs the current developer IP allowlisted.
3. Copy the Atlas driver's SRV connection string and replace its database name with `elevate_realty`, for example:
   `mongodb+srv://USERNAME:PASSWORD@CLUSTER.mongodb.net/elevate_realty?retryWrites=true&w=majority`
4. URL-encode reserved characters in the username or password before inserting them into the URI.
5. Set the completed string as `MONGODB_URI` in the local `.env` or the Render service's environment variables. Never commit `.env` or print the full URI in logs.

The backend connects before listening. `GET /api/health` returns HTTP 200 with `database.status: "connected"` when MongoDB is available, and HTTP 503 otherwise.
