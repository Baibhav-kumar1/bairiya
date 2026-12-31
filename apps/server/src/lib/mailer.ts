import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
import { logger } from './logger.js';

const smtpTransporter =
  env.SMTP_HOST && env.SMTP_USER
    ? nodemailer.createTransport({
        host: env.SMTP_HOST,
        port: env.SMTP_PORT,
        secure: env.SMTP_PORT === 465,
        connectionTimeout: 6000,
        greetingTimeout: 6000,
        socketTimeout: 8000,
        auth: {
          user: env.SMTP_USER,
          pass: env.SMTP_PASS,
        },
      })
    : null;

export interface OtpDispatchResult {
  delivered: boolean;
  provider: string;
  devCode?: string;
}

export async function dispatchOtp(
  target: string,
  channel: 'EMAIL' | 'PHONE',
  purpose: string,
  code: string
): Promise<OtpDispatchResult> {
  if (channel === 'EMAIL' && smtpTransporter) {
    try {
      await smtpTransporter.sendMail({
        from: env.SMTP_FROM,
        to: target,
        subject: `Your Bairiya verification code (${purpose.replace('_', ' ')})`,
        text: `Your Bairiya one-time verification code is ${code}. It expires in 10 minutes. Never share this code.`,
        html: `<div style="font-family:sans-serif;max-width:480px;margin:auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;">
        <h2 style="color:#0f766e;margin:0 0 8px;">Bairiya Security Verification</h2>
        <p style="color:#334155;font-size:14px;">Use this one-time code to continue (${purpose.replace('_', ' ')}):</p>
        <div style="font-size:32px;letter-spacing:8px;font-weight:700;color:#0f172a;padding:16px 0;">${code}</div>
        <p style="color:#64748b;font-size:12px;">Expires in 10 minutes. Never share this code with anyone.</p>
      </div>`,
      });
      return { delivered: true, provider: 'smtp' };
    } catch (err) {
      logger.warn({ err, purpose }, 'SMTP email dispatch failed or timed out');
      return { delivered: false, provider: 'smtp-failed' };
    }
  }

  if (channel === 'PHONE' && env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_FROM_NUMBER) {
    const authHeader = Buffer.from(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`).toString('base64');
    const body = new URLSearchParams({
      To: target,
      From: env.TWILIO_FROM_NUMBER,
      Body: `Bairiya verification code: ${code}. Expires in 10 minutes.`,
    });
    const res = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${authHeader}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body,
      }
    );
    if (!res.ok) {
      logger.warn({ status: res.status }, 'Twilio SMS delivery returned non-OK');
      return { delivered: false, provider: 'twilio' };
    }
    return { delivered: true, provider: 'twilio' };
  }

  logger.info({ channel, purpose }, 'OTP provider not configured; running in local dev mode');
  return {
    delivered: true,
    provider: 'dev-local',
    devCode: env.NODE_ENV !== 'production' && env.DEV_EXPOSE_OTP ? code : undefined,
  };
}
