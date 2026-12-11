import type { VercelRequest, VercelResponse } from '@vercel/node';
import { requireAdmin } from './_utils/adminAccess.js';
import { publicError } from './_utils/errors.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    if (!await requireAdmin(req, res, 'super-admin')) return;
    return await deliverEmail(req.body, res);
  } catch (error) {
    return publicError(res, error);
  }
}

export async function deliverEmail(body: VercelRequest['body'], res: { status(code: number): { json(data: { success: boolean; [field: string]: unknown }): unknown } }) {
  const {
    to,
    subject,
    text,
    html,
    senderName = 'MongoDB Quiz Lab',
    senderEmail = 'monodbquizlab@emtvtech.com'
  } = body || {};

  const cleanTo = typeof to === 'string' ? to.trim().toLowerCase() : '';
  if (!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(cleanTo) || cleanTo.length > 254) {
    return res.status(400).json({ success: false, error: 'Invalid recipient email address.' });
  }

  const activeResendKey = process.env.RESEND_API_KEY;
  const activeBrevoKey = process.env.BREVO_API_KEY;
  const activeWebhook = process.env.CUSTOM_WEBHOOK_URL;

  // 1. Resend API
  if (activeResendKey) {
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${activeResendKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from: `${senderName} <${senderEmail}>`,
          to: [cleanTo],
          subject: subject || 'MongoDB Quiz Lab Notification',
          html: html || `<p>${(text || '').replace(/\n/g, '<br/>')}</p>`,
          text: text || ''
        })
      });

      if (response.ok) {
        const data = await response.json();
        return res.status(200).json({
          success: true,
          provider: 'Resend API',
          data
        });
      } else {
        return res.status(200).json({ 
          success: false, 
          error: 'The email could not be sent. Please try again shortly.'
        });
      }
    } catch (err: any) {
      return res.status(200).json({ success: false, error: 'The email service is temporarily unavailable.' });
    }
  }

  // 2. Brevo API
  if (activeBrevoKey) {
    try {
      const response = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': activeBrevoKey,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          sender: { name: senderName, email: senderEmail },
          to: [{ email: cleanTo }],
          subject: subject || 'MongoDB Quiz Lab Notification',
          htmlContent: html || `<p>${(text || '').replace(/\n/g, '<br/>')}</p>`,
          textContent: text || ''
        })
      });

      if (response.ok) {
        const data = await response.json();
        return res.status(200).json({
          success: true,
          provider: 'Brevo API',
          data
        });
      }
    } catch (err: any) {
      console.error('Email provider unavailable.');
    }
  }

  // 3. Custom Webhook
  if (activeWebhook) {
    try {
      const response = await fetch(activeWebhook, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: cleanTo,
          subject,
          text,
          html,
          timestamp: new Date().toISOString()
        })
      });

      if (response.ok) {
        return res.status(200).json({
          success: true,
          provider: 'Custom Webhook'
        });
      }
    } catch (err: any) {
      console.error('Email provider unavailable.');
    }
  }

  return res.status(200).json({
    success: false,
    message: 'Email is temporarily unavailable. Please try again later.'
  });
}
