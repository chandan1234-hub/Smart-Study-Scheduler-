import { PrismaClient } from '@prisma/client';
import { config } from '../config.js';

export const prisma = config.DATABASE_URL
  ? new PrismaClient()
  : null;

export function requirePrisma() {
  if (!prisma) {
    const error = new Error('Database is not configured');
    error.code = 'DATABASE_NOT_CONFIGURED';
    throw error;
  }

  return prisma;
}
