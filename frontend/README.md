# Studyflow frontend

React + Vite frontend for the Studyflow study planner.

## Run locally

1. Start the backend by following [the backend setup](../backend/README.md).
2. From this directory, install dependencies and start Vite:

   ```sh
   npm install
   npm run dev
   ```

Vite proxies `/api` requests to `http://localhost:3000`. To call a different API
host directly, set `VITE_API_URL` to the backend origin (for example,
`https://api.example.com`); the frontend adds `/api/v1`.

The app loads saved tasks and the selected day's schedule and progress. New
tasks, availability, generated schedules, and task completion changes are
persisted through the backend API.
