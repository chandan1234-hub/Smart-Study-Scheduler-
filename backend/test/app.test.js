import assert from 'node:assert/strict';
import test from 'node:test';
import { z } from 'zod';
import { buildApp } from '../src/app.js';
import { parseRequest } from '../src/lib/validation.js';

function createMemoryDatabase() {
  const state = { tasks: [], availability: [], schedules: [], sessions: [] };
  const database = {
    task: {
      createManyAndReturn: async ({ data }) => {
        const created = data.map((task, index) => ({
          id: `task-${state.tasks.length + index + 1}`,
          actualMinutes: 0,
          status: 'PENDING',
          createdAt: new Date(),
          ...task,
        }));
        state.tasks.push(...created);
        return created;
      },
      findMany: async ({ where } = {}) => state.tasks.filter((task) => (
        (!where?.id || where.id.in.includes(task.id))
        && (!where?.status || (
          Array.isArray(where.status.in)
            ? where.status.in.includes(task.status)
            : where.status === task.status
        ))
      )),
      findUnique: async ({ where }) => state.tasks.find((task) => task.id === where.id) ?? null,
      update: async ({ where, data }) => {
        const task = state.tasks.find((item) => item.id === where.id);
        Object.assign(task, data);
        return task;
      },
    },
    taskHistory: {
      create: async ({ data }) => data,
    },
    studySession: {
      create: async ({ data }) => {
        const created = { id: `session-${state.sessions.length + 1}`, status: 'PENDING', ...data };
        state.sessions.push(created);
        return created;
      },
      updateMany: async ({ where, data }) => {
        const matching = state.sessions.filter(
          (session) => session.taskId === where.taskId && session.status !== 'SKIPPED',
        );
        matching.forEach((session) => Object.assign(session, data));
        return { count: matching.length };
      },
    },
    availability: {
      upsert: async ({ where, create, update }) => {
        const existing = state.availability.find(
          (item) => item.availableDate.getTime() === where.availableDate.getTime(),
        );
        if (existing) {
          Object.assign(existing, update);
          return existing;
        }
        const created = { id: 'availability-1', ...create };
        state.availability.push(created);
        return created;
      },
      findUnique: async ({ where }) => state.availability.find((item) => item.id === where.id) ?? null,
    },
    schedule: {
      create: async ({ data }) => {
        const created = { id: `schedule-${state.schedules.length + 1}`, createdAt: new Date(), ...data };
        state.schedules.push(created);
        return created;
      },
      findFirst: async ({ where }) => {
        const schedule = state.schedules.find(
          (item) => item.scheduleDate.getTime() === where.scheduleDate.getTime(),
        );
        if (!schedule) return null;
        return {
          ...schedule,
          availability: state.availability.find((item) => item.id === schedule.availabilityId),
          sessions: state.sessions
            .filter((session) => session.scheduleId === schedule.id)
            .map((session) => ({
              ...session,
              task: state.tasks.find((task) => task.id === session.taskId) ?? null,
            })),
        };
      },
    },
    $transaction: async (operation) => operation(database),
  };
  return database;
}

test('parseRequest returns validated data and reports Zod issues', () => {
  const schema = z.object({ minutes: z.number().int().positive() });

  assert.deepEqual(parseRequest(schema, { minutes: 25 }), { minutes: 25 });
  assert.throws(
    () => parseRequest(schema, { minutes: -1 }),
    (error) => error.code === 'VALIDATION_ERROR' && error.details.length > 0,
  );
});

test('task, availability, and schedule endpoints persist and return a daily plan', async (context) => {
  const app = await buildApp({ logger: false, prisma: createMemoryDatabase() });
  context.after(() => app.close());

  const taskResponse = await app.inject({
    method: 'POST',
    url: '/api/v1/tasks',
    payload: {
      tasks: [
        { title: 'Read biology', estimatedMinutes: 45, priority: 'HIGH' },
        { title: 'Practice algebra', estimatedMinutes: 30, priority: 'MEDIUM' },
        { title: 'Review notes', estimatedMinutes: 30, priority: 'LOW' },
      ],
    },
  });
  assert.equal(taskResponse.statusCode, 201);
  const { tasks } = taskResponse.json().data;
  assert.equal(tasks.length, 3);

  const availabilityResponse = await app.inject({
    method: 'POST',
    url: '/api/v1/availability',
    payload: {
      availableDate: '2026-12-17',
      availableMinutes: 90,
      startTime: '09:00',
      preferredBreakMinutes: 10,
    },
  });
  assert.equal(availabilityResponse.statusCode, 200);

  const scheduleResponse = await app.inject({
    method: 'POST',
    url: '/api/v1/schedules/generate',
    payload: {
      availabilityId: availabilityResponse.json().data.availabilityId,
      taskIds: tasks.map((task) => task.id),
    },
  });
  const schedule = scheduleResponse.json().data;
  assert.equal(scheduleResponse.statusCode, 201);
  assert.equal(schedule.totalAvailableMinutes, 90);
  assert.equal(schedule.totalStudyMinutes, 75);
  assert.equal(schedule.totalBreakMinutes, 10);
  assert.deepEqual(schedule.sessions.map(({ type, startTime, endTime }) => (
    { type, startTime, endTime }
  )), [
    { type: 'STUDY', startTime: '09:00', endTime: '09:45' },
    { type: 'BREAK', startTime: '09:45', endTime: '09:55' },
    { type: 'STUDY', startTime: '09:55', endTime: '10:25' },
  ]);
  assert.equal(schedule.unscheduledTasks.length, 1);

  const dailySchedule = await app.inject({
    method: 'GET',
    url: '/api/v1/schedules?date=2026-12-17',
  });
  assert.equal(dailySchedule.json().data.scheduleId, schedule.scheduleId);
  assert.equal(dailySchedule.json().data.sessions.length, 3);

  const completionResponse = await app.inject({
    method: 'PATCH',
    url: `/api/v1/tasks/${tasks[0].id}/status`,
    payload: { status: 'COMPLETED', actualMinutes: 42 },
  });
  assert.equal(completionResponse.statusCode, 200);
  assert.equal(completionResponse.json().data.actualMinutes, 42);
  const progressResponse = await app.inject({
    method: 'GET',
    url: '/api/v1/progress/daily?date=2026-12-17',
  });
  assert.equal(progressResponse.json().data.completedTasks, 1);
  assert.equal(progressResponse.json().data.completionPercentage, 50);
});

test('API data routes return a clear service error without database configuration', async (context) => {
  const app = await buildApp({ logger: false, prisma: null });
  context.after(() => app.close());

  const response = await app.inject({ method: 'GET', url: '/api/v1/tasks' });

  assert.equal(response.statusCode, 503);
  assert.equal(response.json().error.code, 'DATABASE_NOT_CONFIGURED');
});

test('GET /healthz reports the service is alive', async (context) => {
  const app = await buildApp();
  context.after(() => app.close());

  const response = await app.inject({ method: 'GET', url: '/healthz' });

  assert.equal(response.statusCode, 200);
  assert.equal(response.json().status, 'ok');
  assert.ok(response.json().timestamp);
});

test('unknown routes use the common error response shape', async (context) => {
  const app = await buildApp({ logger: false });
  context.after(() => app.close());

  const response = await app.inject({ method: 'GET', url: '/missing' });
  const body = response.json();

  assert.equal(response.statusCode, 404);
  assert.equal(body.success, false);
  assert.equal(body.error.code, 'NOT_FOUND');
  assert.equal(body.error.message, 'Route not found');
  assert.deepEqual(body.error.details, []);
});
