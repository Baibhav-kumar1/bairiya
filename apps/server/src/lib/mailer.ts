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
  if (channel === 'EMAIL' && (env.RESEND_API_KEY || env.BREVO_API_KEY)) {
    const subject = `Your Bairiya verification code (${purpose.replace('_', ' ')})`;
    const text = `Your Bairiya one-time verification code is ${code}. It expires in 10 minutes. Never share this code.`;
    const html = `<div style="font-family:sans-serif;max-width:480px;margin:auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;">
      <h2 style="color:#0f766e;margin:0 0 8px;">Bairiya Security Verification</h2>
      <p style="color:#334155;font-size:14px;">Use this one-time code to continue (${purpose.replace('_', ' ')}):</p>
      <div style="font-size:32px;letter-spacing:8px;font-weight:700;color:#0f172a;padding:16px 0;">${code}</div>
      <p style="color:#64748b;font-size:12px;">Expires in 10 minutes. Never share this code with anyone.</p>
      <p style="color:#94a3b8;font-size:11px;margin-top:16px;">Made with love by Baibhav Kumar</p>
    </div>`;

    // Resend HTTPS API (port 443 — works reliably on Render Free tier!)
    if (env.RESEND_API_KEY) {
      try {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${env.RESEND_API_KEY}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: env.SMTP_FROM || 'Bairiya <onboarding@resend.dev>',
            to: [target],
            subject,
            text,
            html,
          }),
        });
        if (!res.ok) {
          logger.warn({ status: res.status }, 'Resend API returned non-OK');
          return { delivered: false, provider: 'resend-error' };
        }
        return { delivered: true, provider: 'resend' };
      } catch (err) {
        logger.warn({ err }, 'Resend API error');
        return { delivered: false, provider: 'resend-error' };
      }
    }

    // Brevo HTTPS API (port 443 — free 300 emails/day, works on Render Free tier & sends to ANY email!)
    if (env.BREVO_API_KEY) {
      try {
        const cleanFrom = (env.SMTP_FROM || '').trim().replace(/^["']|["']$/g, '');
        const fromMatch = cleanFrom.match(/^(.*)<([^>]+)>/);
        const senderName = (fromMatch ? fromMatch[1].trim().replace(/^["']|["']$/g, '') : 'Bairiya') || 'Bairiya';
        const senderEmail = (fromMatch ? fromMatch[2].trim() : cleanFrom.includes('@') ? cleanFrom : env.SMTP_USER).trim();
        const res = await fetch('https://api.brevo.com/v3/smtp/email', {
          method: 'POST',
          headers: {
            'api-key': env.BREVO_API_KEY.trim(),
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            sender: { name: senderName, email: senderEmail },
            to: [{ email: target }],
            subject,
            textContent: text,
            htmlContent: html,
          }),
        });
        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          logger.warn({ status: res.status, senderEmail, errText }, 'Brevo API returned non-OK');
          return { delivered: false, provider: 'brevo-error' };
        }
        logger.info({ senderEmail, purpose }, 'OTP email delivered via Brevo API');
        return { delivered: true, provider: 'brevo' };
      } catch (err) {
        logger.warn({ err }, 'Brevo API error');
        return { delivered: false, provider: 'brevo-error' };
      }
    }
  }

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
