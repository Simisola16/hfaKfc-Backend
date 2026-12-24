/**
 * Microsoft Azure Graph API Mail Service (OAuth2 Client Credentials Flow)
 */

let cachedToken = null;
let cachedTokenExpiry = 0;

async function getAzureAccessToken() {
  const tenantId = process.env.AZURE_TENANT_ID;
  const clientId = process.env.AZURE_CLIENT_ID;
  const clientSecret = process.env.AZURE_CLIENT_SECRET;

  if (!tenantId || !clientId || !clientSecret) {
    throw new Error('Microsoft Azure email credentials are not configured.');
  }

  if (cachedToken && Date.now() < cachedTokenExpiry - 60_000) {
    return cachedToken;
  }

  const tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`;
  const params = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    scope: 'https://graph.microsoft.com/.default',
    grant_type: 'client_credentials'
  });

  const res = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString()
  });

  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || 'Failed to authenticate with Microsoft Azure.');
  }

  cachedToken = data.access_token;
  cachedTokenExpiry = Date.now() + (Number(data.expires_in) || 3500) * 1000;
  return cachedToken;
}

export async function sendAzureEmail({ to, subject, html, cc = [] }) {
  const senderEmail = process.env.AZURE_SENDER_EMAIL;
  if (!senderEmail) {
    throw new Error('AZURE_SENDER_EMAIL is not configured.');
  }

  const recipients = (Array.isArray(to) ? to : [to])
    .map((e) => String(e || '').trim())
    .filter(Boolean);

  if (recipients.length === 0) {
    throw new Error('At least one recipient email address is required.');
  }

  const accessToken = await getAzureAccessToken();
  const sendUrl = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(senderEmail)}/sendMail`;

  const payload = {
    message: {
      subject,
      body: {
        contentType: 'HTML',
        content: html
      },
      toRecipients: recipients.map((address) => ({ emailAddress: { address } })),
      ...(cc.length > 0
        ? {
            ccRecipients: cc
              .map((e) => String(e || '').trim())
              .filter(Boolean)
              .map((address) => ({ emailAddress: { address } }))
          }
        : {})
    },
    saveToSentItems: true
  };

  const res = await fetch(sendUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Azure Graph sendMail failed (${res.status}): ${errText}`);
  }

  return { sent: true, to: recipients, sender: senderEmail };
}

function esc(val) {
  return String(val ?? '—')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

const CHECKLIST_POINTS = [
  { code: '1.1', scoreKey: 'ScoreCommentsA1', commentKey: 'MsgA1' },
  { code: '1.2', scoreKey: 'ScoreCommentsA2', commentKey: 'MsgA2' },
  { code: '1.3', scoreKey: 'ScoreCommentsA3', commentKey: 'MsgA3' },
  { code: '1.4', scoreKey: 'ScoreCommentsA4', commentKey: 'MsgA4' },
  { code: '2.1', scoreKey: 'ScoreCommentsB1', commentKey: 'MsgB1' },
  { code: '2.2', scoreKey: 'ScoreCommentsB2', commentKey: 'MsgB2' },
  { code: '2.3', scoreKey: 'ScoreCommentsB3', commentKey: 'MsgB3' },
  { code: '3.1', scoreKey: 'ScoreCommentsC1', commentKey: 'MsgC1' },
  { code: '3.2', scoreKey: 'ScoreCommentsC2', commentKey: 'MsgC2' },
  { code: '4.1', scoreKey: 'ScoreCommentsD1', commentKey: 'MsgD1' }
];

export function buildOutcomeSheetEmailHtml(audit, { recipientName = '', message = '', sharedBy = 'HFA Admin' } = {}) {
  const outcomeData = audit.outcomeData || {};
  const scores = audit.checklistScores || {};
  const comments = audit.checklistComments || {};

  const rowsHtml = CHECKLIST_POINTS.map((pt) => {
    const raw = scores[pt.scoreKey];
    const score = raw && raw !== 'Select Option' ? raw : '—';
    const comment = comments[pt.commentKey] || '—';
    return `
      <tr>
        <td style="padding:8px 10px;border:1px solid #e2e8f0;font-weight:700;color:#064e2b;">${pt.code}</td>
        <td style="padding:8px 10px;border:1px solid #e2e8f0;font-weight:700;">${esc(score)}</td>
        <td style="padding:8px 10px;border:1px solid #e2e8f0;color:#334155;">${esc(comment)}</td>
      </tr>`;
  }).join('');

  return `
  <div style="font-family:Arial,Helvetica,sans-serif;max-width:740px;margin:0 auto;color:#0f172a;background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;">
    <div style="background:#064e2b;color:#ffffff;padding:20px 24px;">
      <div style="font-size:12px;text-transform:uppercase;letter-spacing:1px;color:#a7f3d0;font-weight:700;">Halal Food Authority (HFA)</div>
      <h2 style="margin:4px 0 0;font-size:20px;">KFC Audit Outcome Sheet</h2>
      <div style="font-size:13px;color:#d1fae5;margin-top:4px;">
        Franchisee: <strong>${esc(audit.franchisee)}</strong> &nbsp;|&nbsp; Store: <strong>${esc(audit.storeName)}</strong>
      </div>
    </div>

    <div style="padding:22px 24px;">
      ${recipientName ? `<p style="margin:0 0 12px;font-size:14px;">Dear <strong>${esc(recipientName)}</strong>,</p>` : ''}
      <p style="margin:0 0 16px;font-size:13px;color:#334155;line-height:1.6;">
        Please find below the official Halal Audit Outcome Sheet for <strong>${esc(audit.storeName)}</strong> (Branch Code: <strong>${esc(audit.branchCode || audit.storeId)}</strong>), shared by <strong>${esc(sharedBy)}</strong>.
      </p>
      ${message ? `<div style="margin:0 0 16px;padding:12px 14px;background:#f0fdf4;border-left:4px solid #059669;font-size:13px;color:#065f46;"><strong>Note from HFA:</strong> ${esc(message)}</div>` : ''}

      <table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:18px;">
        <tbody>
          <tr><td style="padding:7px 10px;border:1px solid #e2e8f0;background:#f8fafc;font-weight:700;width:34%;">Branch Code</td><td style="padding:7px 10px;border:1px solid #e2e8f0;">${esc(audit.branchCode || audit.storeId)}</td></tr>
          <tr><td style="padding:7px 10px;border:1px solid #e2e8f0;background:#f8fafc;font-weight:700;">Store Address</td><td style="padding:7px 10px;border:1px solid #e2e8f0;">${esc(audit.address)}</td></tr>
          <tr><td style="padding:7px 10px;border:1px solid #e2e8f0;background:#f8fafc;font-weight:700;">Store Representative</td><td style="padding:7px 10px;border:1px solid #e2e8f0;">${esc(outcomeData.storeRep || audit.storeRepresentative)}</td></tr>
          <tr><td style="padding:7px 10px;border:1px solid #e2e8f0;background:#f8fafc;font-weight:700;">Designation</td><td style="padding:7px 10px;border:1px solid #e2e8f0;">${esc(outcomeData.designation || audit.designation)}</td></tr>
          <tr><td style="padding:7px 10px;border:1px solid #e2e8f0;background:#f8fafc;font-weight:700;">Auditor</td><td style="padding:7px 10px;border:1px solid #e2e8f0;">${esc(outcomeData.auditorName || audit.auditor)}</td></tr>
          <tr><td style="padding:7px 10px;border:1px solid #e2e8f0;background:#f8fafc;font-weight:700;">Audit Date</td><td style="padding:7px 10px;border:1px solid #e2e8f0;">${esc(audit.auditDate)}</td></tr>
          <tr><td style="padding:7px 10px;border:1px solid #e2e8f0;background:#f8fafc;font-weight:700;">Time In / Time Out</td><td style="padding:7px 10px;border:1px solid #e2e8f0;">${esc(outcomeData.timeIn || audit.timeIn)} / ${esc(audit.timeOut)}</td></tr>
          <tr><td style="padding:7px 10px;border:1px solid #e2e8f0;background:#f8fafc;font-weight:700;">Auditor Recommendation</td><td style="padding:7px 10px;border:1px solid #e2e8f0;font-weight:700;color:#064e2b;">${esc(audit.auditorRecommendation || audit.category)}</td></tr>
          <tr><td style="padding:7px 10px;border:1px solid #e2e8f0;background:#f8fafc;font-weight:700;">Audit Status</td><td style="padding:7px 10px;border:1px solid #e2e8f0;font-weight:700;">${esc(audit.category)}</td></tr>
          ${audit.recommendationReason ? `<tr><td style="padding:7px 10px;border:1px solid #e2e8f0;background:#f8fafc;font-weight:700;">Auditor Reason</td><td style="padding:7px 10px;border:1px solid #e2e8f0;">${esc(audit.recommendationReason)}</td></tr>` : ''}
          ${audit.adminDecisionReason ? `<tr><td style="padding:7px 10px;border:1px solid #e2e8f0;background:#ecfdf5;font-weight:700;color:#065f46;">HFA Admin Judgment Reason</td><td style="padding:7px 10px;border:1px solid #e2e8f0;color:#065f46;">${esc(audit.adminDecisionReason)}</td></tr>` : ''}
        </tbody>
      </table>

      <h3 style="margin:0 0 8px;font-size:14px;text-transform:uppercase;color:#0f172a;">Checklist Summary</h3>
      <table style="width:100%;border-collapse:collapse;font-size:12.5px;margin-bottom:18px;">
        <thead>
          <tr style="background:#0f172a;color:#ffffff;">
            <th style="padding:8px 10px;text-align:left;width:18%;">Audit Point</th>
            <th style="padding:8px 10px;text-align:left;width:18%;">Score</th>
            <th style="padding:8px 10px;text-align:left;">Comment</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>

      <div style="padding:12px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;font-size:12px;color:#475569;line-height:1.6;">
        <strong style="color:#0f172a;display:block;margin-bottom:4px;">SCORING MATRIX</strong>
        &bull; 1 x L3 = Fail &amp; potential loss of license if found to sell non-halal chicken (or 2 follow up audits).<br/>
        &bull; 2 x L2 = Fail &amp; 2 follow up audits.<br/>
        &bull; 2 x L1 &amp; 1 x L2 = Fail &amp; 1 follow up audit.<br/>
        &bull; 3 x L1 = Fail &amp; 1 follow up audit.
      </div>
    </div>

    <div style="background:#f1f5f9;padding:12px 24px;font-size:11px;color:#64748b;text-align:center;">
      Halal Food Authority (HFA) &bull; Official KFC Audit Outcome Sheet Notification
    </div>
  </div>`;
}
