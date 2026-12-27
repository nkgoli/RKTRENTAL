import type { PrismaClient } from '@prisma/client';
import { connect } from './connect';

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const db = globalForPrisma.prisma ?? connect();

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db;
