import { z } from 'zod';
import { errorResponse, successResponse } from '../lib/responses.js';
import { parseRequest } from '../lib/validation.js';

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(
  (value) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  },
  'Enter a valid calendar date',
);
const prioritySchema = z.enum(['LOW', 'MEDIUM', 'HIGH']);
const difficultySchema = z.enum(['EASY', 'MEDIUM', 'HARD']);
const taskInputSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).optional().nullable(),
  estimatedMinutes: z.number().int().min(5).max(1440),
  priority: prioritySchema.default('MEDIUM'),
  difficulty: difficultySchema.default('MEDIUM'),
  deadline: dateSchema.optional().nullable(),
});
const availabilitySchema = z.object({
  availableDate: dateSchema,
  availableMinutes: z.number().int().min(1).max(1440),
  startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  preferredBreakMinutes: z.number().int().min(0).max(60).default(10),
}).refine(({ startTime, availableMinutes }) => {
  const [hour, minute] = startTime.split(':').map(Number);
  return hour * 60 + minute + availableMinutes <= 1440;
}, 'Available study time must end before midnight');

function databaseOrThrow(database) {
  if (!database) {
    const error = new Error('Database is not configured');
    error.code = 'DATABASE_NOT_CONFIGURED';
    throw error;
  }
  return database;
}

function dateAtMidnight(date) {
  return new Date(`${date}T00:00:00.000Z`);
}

function toTime(date) {
  return date.toISOString().slice(11, 16);
}

function notFound(message) {
  const error = new Error(message);
  error.statusCode = 404;
  throw error;
}

function taskResponse(task) {
  return {
    id: task.id,
    title: task.title,
    description: task.description,
    estimatedMinutes: task.estimatedMinutes,
    actualMinutes: task.actualMinutes,
    priority: task.priority,
    difficulty: task.difficulty,
    deadline: task.deadline?.toISOString().slice(0, 10) ?? null,
    status: task.status,
    createdAt: task.createdAt,
  };
}

function scheduleResponse(schedule, sessions = schedule.sessions ?? []) {
  const date = schedule.scheduleDate.toISOString().slice(0, 10);
  return {
    scheduleId: schedule.id,
    date,
    totalAvailableMinutes: schedule.availability?.availableMinutes ?? (
      schedule.totalStudyMinutes + schedule.totalBreakMinutes
    ),
    totalStudyMinutes: schedule.totalStudyMinutes,
    totalBreakMinutes: schedule.totalBreakMinutes,
    sessions: sessions.map((session) => ({
      id: session.id,
      taskId: session.taskId,
      title: session.title,
      type: session.type,
      startTime: toTime(session.startTime),
      endTime: toTime(session.endTime),
      durationMinutes: Math.round((session.endTime - session.startTime) / 60000),
      status: session.status,
      taskStatus: session.task?.status,
    })),
  };
}

export async function registerApiRoutes(app, database) {
  app.get('/api/v1/tasks', async (request, reply) => {
    const db = databaseOrThrow(database);
    const { status } = parseRequest(
      z.object({
        status: z.enum(['PENDING', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']).optional(),
      }),
      request.query,
    );
    const tasks = await db.task.findMany({
      where: status ? { status } : undefined,
      orderBy: [{ status: 'asc' }, { deadline: 'asc' }, { createdAt: 'desc' }],
    });
    return reply.send(successResponse({ tasks: tasks.map(taskResponse) }, 'Tasks retrieved'));
  });

  app.post('/api/v1/tasks', async (request, reply) => {
    const db = databaseOrThrow(database);
    const { tasks: taskInputs } = parseRequest(
      z.object({ tasks: z.array(taskInputSchema).min(1).max(100) }),
      request.body,
    );
    const tasks = await db.task.createManyAndReturn({
      data: taskInputs.map((task) => ({
        ...task,
        deadline: task.deadline ? dateAtMidnight(task.deadline) : null,
      })),
      orderBy: { createdAt: 'asc' },
    });
    return reply.code(201).send(
      successResponse({ tasks: tasks.map(taskResponse) }, 'Tasks created successfully'),
    );
  });

  app.patch('/api/v1/tasks/:taskId/status', async (request, reply) => {
    const db = databaseOrThrow(database);
    const { status, actualMinutes } = parseRequest(
      z.object({
        status: z.enum(['PENDING', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']),
        actualMinutes: z.number().int().min(0).max(1440).optional(),
      }),
      request.body,
    );
    const existing = await db.task.findUnique({ where: { id: request.params.taskId } });
    if (!existing) notFound('Task not found');
    const updated = await db.$transaction(async (tx) => {
      const task = await tx.task.update({
        where: { id: existing.id },
        data: {
          status,
          ...(actualMinutes === undefined ? {} : { actualMinutes }),
          completedAt: status === 'COMPLETED' ? new Date() : null,
        },
      });
      await tx.taskHistory.create({
        data: { taskId: task.id, previousStatus: existing.status, newStatus: status },
      });
      await tx.studySession.updateMany({
        where: { taskId: task.id, status: { not: 'SKIPPED' } },
        data: { status: status === 'COMPLETED' ? 'COMPLETED' : 'PENDING' },
      });
      return task;
    });
    return reply.send(successResponse(taskResponse(updated), 'Task status updated'));
  });

  app.patch('/api/v1/tasks/:taskId', async (request, reply) => {
    const db = databaseOrThrow(database);
    const updates = parseRequest(taskInputSchema.partial(), request.body);
    if (!await db.task.findUnique({ where: { id: request.params.taskId } })) {
      notFound('Task not found');
    }
    const data = {
      ...updates,
      ...(updates.deadline === undefined
        ? {}
        : { deadline: updates.deadline ? dateAtMidnight(updates.deadline) : null }),
    };
    const task = await db.task.update({
      where: { id: request.params.taskId },
      data,
    });
    return reply.send(successResponse(taskResponse(task), 'Task updated'));
  });

  app.delete('/api/v1/tasks/:taskId', async (request, reply) => {
    const db = databaseOrThrow(database);
    if (!await db.task.findUnique({ where: { id: request.params.taskId } })) {
      notFound('Task not found');
    }
    await db.task.delete({ where: { id: request.params.taskId } });
    return reply.send(successResponse({ id: request.params.taskId }, 'Task deleted'));
  });

  app.post('/api/v1/availability', async (request, reply) => {
    const db = databaseOrThrow(database);
    const input = parseRequest(availabilitySchema, request.body);
    const availability = await db.availability.upsert({
      where: { availableDate: dateAtMidnight(input.availableDate) },
      create: {
        ...input,
        availableDate: dateAtMidnight(input.availableDate),
      },
      update: {
        availableMinutes: input.availableMinutes,
        startTime: input.startTime,
        preferredBreakMinutes: input.preferredBreakMinutes,
      },
    });
    return reply.send(successResponse({
      availabilityId: availability.id,
      availableDate: availability.availableDate.toISOString().slice(0, 10),
      availableMinutes: availability.availableMinutes,
      startTime: availability.startTime,
      preferredBreakMinutes: availability.preferredBreakMinutes,
    }, 'Study availability saved'));
  });

  app.post('/api/v1/schedules/generate', async (request, reply) => {
    const db = databaseOrThrow(database);
    const input = parseRequest(z.object({
      availabilityId: z.string().min(1),
      taskIds: z.array(z.string().min(1)).min(1).max(100),
      preferences: z.object({
        breakMinutes: z.number().int().min(0).max(60).optional(),
        includeBufferTime: z.boolean().optional(),
      }).optional(),
    }), request.body);
    const availability = await db.availability.findUnique({
      where: { id: input.availabilityId },
    });
    if (!availability) notFound('Study availability not found');
    const tasks = await db.task.findMany({
      where: { id: { in: input.taskIds }, status: { in: ['PENDING', 'IN_PROGRESS'] } },
    });
    if (tasks.length !== new Set(input.taskIds).size) {
      notFound('One or more selected tasks are unavailable');
    }

    const priority = { HIGH: 0, MEDIUM: 1, LOW: 2 };
    tasks.sort((a, b) => priority[a.priority] - priority[b.priority]
      || (a.deadline?.getTime() ?? Infinity) - (b.deadline?.getTime() ?? Infinity)
      || a.createdAt.getTime() - b.createdAt.getTime());

    const breakMinutes = input.preferences?.breakMinutes
      ?? availability.preferredBreakMinutes;
    const scheduleDate = availability.availableDate;
    const [hour, minute] = availability.startTime.split(':').map(Number);
    let cursor = new Date(scheduleDate);
    cursor.setUTCHours(hour, minute, 0, 0);
    let remainingMinutes = availability.availableMinutes;
    let totalStudyMinutes = 0;
    let totalBreakMinutes = 0;
    const planned = [];
    const unscheduledTasks = [];

    for (const task of tasks) {
      const requiredBreak = planned.length ? breakMinutes : 0;
      if (task.estimatedMinutes + requiredBreak > remainingMinutes) {
        unscheduledTasks.push({ id: task.id, title: task.title, priority: task.priority });
        continue;
      }
      if (requiredBreak > 0) {
        const endTime = new Date(cursor.getTime() + requiredBreak * 60000);
        planned.push({
          taskId: null,
          title: 'Short Break',
          type: 'BREAK',
          startTime: cursor,
          endTime,
        });
        cursor = endTime;
        remainingMinutes -= requiredBreak;
        totalBreakMinutes += requiredBreak;
      }
      const endTime = new Date(cursor.getTime() + task.estimatedMinutes * 60000);
      planned.push({
        taskId: task.id,
        title: task.title,
        type: 'STUDY',
        startTime: cursor,
        endTime,
      });
      cursor = endTime;
      remainingMinutes -= task.estimatedMinutes;
      totalStudyMinutes += task.estimatedMinutes;
    }

    if (planned.length === 0) {
      return reply.code(400).send(errorResponse(
        'NO_TASKS_FIT',
        'None of the selected tasks fit within the available study time',
      ));
    }

    const schedule = await db.$transaction(async (tx) => {
      const createdSchedule = await tx.schedule.create({
        data: {
          availabilityId: availability.id,
          scheduleDate,
          totalStudyMinutes,
          totalBreakMinutes,
        },
      });
      const sessions = [];
      for (const session of planned) {
        sessions.push(await tx.studySession.create({
          data: { ...session, scheduleId: createdSchedule.id },
        }));
      }
      return { ...createdSchedule, availability, sessions };
    });

    return reply.code(201).send(successResponse({
      ...scheduleResponse(schedule),
      unscheduledTasks,
      warnings: unscheduledTasks.length
        ? ['Some tasks did not fit into the available study time.']
        : [],
    }, 'Study schedule generated successfully'));
  });

  app.get('/api/v1/schedules/:scheduleId', async (request, reply) => {
    const db = databaseOrThrow(database);
    const schedule = await db.schedule.findUnique({
      where: { id: request.params.scheduleId },
      include: {
        availability: true,
        sessions: { include: { task: true }, orderBy: { startTime: 'asc' } },
      },
    });
    if (!schedule) notFound('Schedule not found');
    return reply.send(successResponse(scheduleResponse(schedule), 'Schedule retrieved'));
  });

  app.get('/api/v1/schedules', async (request, reply) => {
    const db = databaseOrThrow(database);
    const date = request.query.date ?? new Date().toISOString().slice(0, 10);
    const validatedDate = parseRequest(dateSchema, date);
    const schedule = await db.schedule.findFirst({
      where: { scheduleDate: dateAtMidnight(validatedDate) },
      orderBy: { createdAt: 'desc' },
      include: {
        sessions: { include: { task: true }, orderBy: { startTime: 'asc' } },
        availability: true,
      },
    });
    return reply.send(successResponse(
      schedule ? scheduleResponse(schedule) : null,
      'Schedule retrieved',
    ));
  });

  app.get('/api/v1/progress/daily', async (request, reply) => {
    const db = databaseOrThrow(database);
    const date = parseRequest(dateSchema, request.query.date
      ?? new Date().toISOString().slice(0, 10));
    const schedule = await db.schedule.findFirst({
      where: { scheduleDate: dateAtMidnight(date) },
      orderBy: { createdAt: 'desc' },
      include: { sessions: { include: { task: true } } },
    });
    const taskSessions = schedule?.sessions.filter(
      (session) => session.type === 'STUDY' && session.taskId,
    ) ?? [];
    const taskStatuses = new Map(taskSessions.map((session) => [
      session.taskId,
      session.task?.status ?? 'PENDING',
    ]));
    const completedTasks = [...taskStatuses.values()].filter((status) => status === 'COMPLETED').length;
    const totalTasks = taskStatuses.size;
    const data = {
      date,
      totalTasks,
      completedTasks,
      pendingTasks: totalTasks - completedTasks,
      completionPercentage: totalTasks ? Math.round((completedTasks / totalTasks) * 100) : 0,
      scheduledStudyMinutes: schedule?.totalStudyMinutes ?? 0,
      actualStudyMinutes: taskSessions.reduce(
        (total, session) => total + (session.task?.actualMinutes ?? 0),
        0,
      ),
    };
    return reply.send(successResponse(data, 'Daily progress retrieved'));
  });
}
