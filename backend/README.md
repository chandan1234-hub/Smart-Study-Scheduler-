# StudyFlow AI backend

Fastify API using JavaScript, PostgreSQL, Prisma, Zod-backed environment validation, and the OpenAI SDK.

## Setup

1. Install Node.js 20.19+ or 22.12+.
2. From this directory, install dependencies:

   ```sh
   npm install
   ```

3. Copy `.env.example` to `.env` and set `DATABASE_URL`. Set `OPENAI_API_KEY` when enabling AI features.
4. Generate the Prisma client and apply the schema to your local PostgreSQL database:

   ```sh
   npm run db:generate
   npm run db:push
   ```

5. Start the API:

   ```sh
   npm run dev
   ```

The API listens on port `3000` by default. Configure `PORT` and `FRONTEND_ORIGIN` in `.env` as needed.

After changing `prisma/schema.prisma`, regenerate the Prisma client and apply
the schema before starting the API:

```sh
npm run db:generate
npm run db:push
```

## Health checks

- `GET /healthz` is a liveness check and does not require the database.
- `GET /readyz` verifies PostgreSQL connectivity and returns `503` if the database is not configured or available.

## Commands

- `npm test` runs the API tests.
- `npm run db:migrate` creates/applies a development migration.
- `npm run db:studio` opens Prisma Studio.

## Frontend API

The Vite frontend uses the following JSON endpoints under `/api/v1`:

- `GET /tasks`, `POST /tasks`, `PATCH /tasks/:taskId`,
  `PATCH /tasks/:taskId/status`, and `DELETE /tasks/:taskId`
- `POST /availability`
- `POST /schedules/generate`, `GET /schedules?date=YYYY-MM-DD`, and
  `GET /schedules/:scheduleId`
- `GET /progress/daily?date=YYYY-MM-DD`

Schedule generation is deterministic and respects the saved study-time limit,
task priority, deadlines, and preferred break duration. Tasks that do not fit
are returned as unscheduled and remain available for a later plan.

AI and database clients are initialized only when their credentials/configuration are provided. Keep secrets in `.env`; do not commit it.
