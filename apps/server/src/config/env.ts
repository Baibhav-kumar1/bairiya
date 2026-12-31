import 'dotenv/config';
import { z } from 'zod';
import crypto from 'node:crypto';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  CLIENT_ORIGIN: z.string().default('http://localhost:5173'),
  PUBLIC_APP_URL: z.string().default('http://localhost:5173'),
  DATABASE_URL: z.string().default('postgresql://bairiya:bairiya_dev_password@localhost:5432/bairiya?schema=public'),
  REDIS_URL: z.string().optional().default(''),
  JWT_ACCESS_SECRET: z.string().min(16).default(crypto.randomBytes(32).toString('hex')),
  JWT_REFRESH_SECRET: z.string().min(16).default(crypto.randomBytes(32).toString('hex')),
  MASTER_ENCRYPTION_KEY: z.string().min(32).default('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'),
  CSRF_SECRET: z.string().min(16).default(crypto.randomBytes(32).toString('hex')),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_EXPIRES_DAYS: z.coerce.number().int().positive().default(30),
  COOKIE_SECURE: z.string().transform((v) => v === 'true').default('false'),
  COOKIE_SAME_SITE: z.enum(['strict', 'lax', 'none']).default('strict'),
  GOOGLE_CLIENT_ID: z.string().optional().default(''),
  DEV_EXPOSE_OTP: z.string().transform((v) => v === 'true').default('true'),
  RESEND_API_KEY: z.string().optional().default(''),
  BREVO_API_KEY: z.string().optional().default(''),
  SMTP_HOST: z.string().optional().default(''),
  SMTP_PORT: z.coerce.number().int().optional().default(587),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASS: z.string().optional().default(''),
  SMTP_FROM: z.string().default('Bairiya <no-reply@bairiya.app>'),
  TWILIO_ACCOUNT_SID: z.string().optional().default(''),
  TWILIO_AUTH_TOKEN: z.string().optional().default(''),
  TWILIO_FROM_NUMBER: z.string().optional().default(''),
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  LOCAL_STORAGE_DIR: z.string().default('.data/storage'),
  S3_ENDPOINT: z.string().optional().default(''),
  S3_REGION: z.string().default('us-east-1'),
  S3_BUCKET: z.string().default('bairiya-encrypted-media'),
  S3_ACCESS_KEY_ID: z.string().optional().default(''),
  S3_SECRET_ACCESS_KEY: z.string().optional().default(''),
  MAX_UPLOAD_SIZE_MB: z.coerce.number().int().positive().default(50),
  CLAMAV_HOST: z.string().optional().default(''),
  CLAMAV_PORT: z.coerce.number().int().default(3310),
  STUN_URLS: z.string().default('stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302'),
  TURN_URLS: z.string().optional().default(''),
  TURN_USERNAME: z.string().optional().default(''),
  TURN_CREDENTIAL: z.string().optional().default(''),
  SFU_PROVIDER: z.enum(['mesh', 'livekit', 'mediasoup']).default('mesh'),
  SFU_URL: z.string().optional().default(''),
  SFU_API_KEY: z.string().optional().default(''),
  SFU_API_SECRET: z.string().optional().default(''),
  VAPID_SUBJECT: z.string().default('mailto:security@bairiya.app'),
  VAPID_PUBLIC_KEY: z.string().optional().default(''),
  VAPID_PRIVATE_KEY: z.string().optional().default(''),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;

if (env.NODE_ENV === 'production') {
  if (env.MASTER_ENCRYPTION_KEY.startsWith('0123456789abcdef')) {
    throw new Error('MASTER_ENCRYPTION_KEY must be set to a unique secret in production.');
  }
  if (!process.env.JWT_ACCESS_SECRET || !process.env.JWT_REFRESH_SECRET) {
    throw new Error('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be explicitly set in production.');
  }
}

export const allowedOrigins = env.CLIENT_ORIGIN.split(',')
  .map((o) => o.trim().replace(/\/+$/, ''))
  .filter(Boolean);
export const maxUploadBytes = env.MAX_UPLOAD_SIZE_MB * 1024 * 1024;
