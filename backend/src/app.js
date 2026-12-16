import Fastify from 'fastify';
import cors from '@fastify/cors';
import { config } from './config.js';
import { prisma } from './db/prisma.js';
import { errorResponse, successResponse } from './lib/responses.js';
import { registerApiRoutes } from './routes/api.js';

export async function buildApp(options = {}) {
  const app = Fastify({
    logger: options.logger ?? {
      level: config.NODE_ENV === 'test' ? 'silent' : 'info',
    },
  });
  const database = Object.hasOwn(options, 'prisma') ? options.prisma : prisma;

  await app.register(cors, {
    origin: config.FRONTEND_ORIGIN,
  });

  app.get('/healthz', async () => ({
    status: 'ok',
    timestamp: new Date().toISOString(),
  }));

  app.get('/readyz', async (request, reply) => {
    if (!database) {
      return reply
        .code(503)
        .send(errorResponse('DATABASE_NOT_CONFIGURED', 'Database is not configured'));
    }

    try {
      await database.$queryRaw`SELECT 1`;
      return successResponse({ status: 'ready' }, 'Service is ready');
    } catch (error) {
      request.log.error({ err: error }, 'Database readiness check failed');
      return reply
        .code(503)
        .send(errorResponse('DATABASE_UNAVAILABLE', 'Database is unavailable'));
    }
  });

  await registerApiRoutes(app, database);

  app.setNotFoundHandler((_request, reply) => {
    return reply
      .code(404)
      .send(errorResponse('NOT_FOUND', 'Route not found'));
  });

  app.setErrorHandler((error, request, reply) => {
    if (error.code === 'VALIDATION_ERROR') {
      return reply
        .code(400)
        .send(errorResponse('VALIDATION_ERROR', 'Invalid request data', error.details));
    }

    if (error.validation) {
      const details = error.validation.map(({ instancePath, message, keyword }) => ({
        path: instancePath || '/',
        message: message ?? 'Invalid value',
        rule: keyword,
      }));

      return reply
        .code(400)
        .send(errorResponse('VALIDATION_ERROR', 'Invalid request data', details));
    }

    if (error.code === 'DATABASE_NOT_CONFIGURED') {
      return reply
        .code(503)
        .send(errorResponse('DATABASE_NOT_CONFIGURED', error.message));
    }

    request.log.error({ err: error }, 'Request failed');
    const statusCode = error.statusCode && error.statusCode < 500
      ? error.statusCode
      : 500;

    return reply
      .code(statusCode)
      .send(errorResponse(
        statusCode === 500 ? 'INTERNAL_SERVER_ERROR' : 'REQUEST_ERROR',
        statusCode === 500 ? 'An unexpected error occurred' : error.message,
      ));
  });

  app.addHook('onClose', async () => {
    if (!Object.hasOwn(options, 'prisma')) await prisma?.$disconnect();
  });

  return app;
}
