import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const TEMPLATE_PATH = path.resolve(__dirname, '../assets/hfa-cert-template.jpg');

export function buildCertificateS3Key({ certificateNo, storeIdNo, uniqueToken }) {
  const safeCert = String(certificateNo || 'CERT')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toUpperCase();
  const safeStore = String(storeIdNo || 'STORE')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '');
  const token = String(uniqueToken || crypto.randomBytes(4).toString('hex')).toUpperCase();
  return `kfc-portal/certificates/${safeCert}-${safeStore}-${token}.pdf`;
}

export function buildS3PublicUrl(key) {
  const bucket = process.env.AWS_S3_BUCKET_NAME || 'hfaportal';
  const region = process.env.AWS_REGION || 'eu-west-2';
  return `https://${bucket}.s3.${region}.amazonaws.com/${key}`;
}

/**
 * Generates an official, edit-protected (owner-password locked) A4 HFA Halal Certificate PDF
 * using the exact official HFA certificate template (300 DPI) and stamping ONLY the 6 editable
 * fields + auto-generated unique scannable QR code at the exact official coordinates.
 *
 * View & high-resolution print are allowed without a user password;
 * editing, copying, annotating, form-filling, and document assembly are locked.
 */
export async function generateProtectedCertificatePdf({
  certificateNo,
  dateOfIssue,
  dateOfExpiry,
  companyName,
  storeAddress,
  storeIdNo,
  qrUrl
}) {
  if (!fs.existsSync(TEMPLATE_PATH)) {
    throw new Error('Official HFA certificate template asset is missing on server.');
  }

  const safeCertNo = String(certificateNo || '').trim();
  const safeIssue = String(dateOfIssue || '').trim();
  const safeExpiry = String(dateOfExpiry || '').trim();
  const safeCompany = String(companyName || '').trim();
  const safeAddress = String(storeAddress || '').trim();
  const safeStoreId = String(storeIdNo || '').trim();
  const targetQrUrl = String(qrUrl || 'https://www.halalfoodauthority.com').trim();

  // Generate crisp high-resolution QR code PNG buffer
  const qrBuffer = await QRCode.toBuffer(targetQrUrl, {
    type: 'png',
    errorCorrectionLevel: 'M',
    margin: 1,
    width: 386,
    color: {
      dark: '#000000',
      light: '#ffffff'
    }
  });

  const ownerPassword = String(process.env.CERT_PDF_OWNER_PASSWORD || '').trim();
  if (!ownerPassword) {
    throw new Error('CERT_PDF_OWNER_PASSWORD is not configured in environment variables.');
  }

  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size: [595, 842], // Exact official A4 dimensions matching the HFA template PDF
        margin: 0,
        ownerPassword,
        permissions: {
          printing: 'highResolution',
          modifying: false,
          copying: false,
          annotating: false,
          fillingForms: false,
          contentAccessibility: true,
          documentAssembly: false
        },
        info: {
          Title: `HFA Halal Certificate - ${safeCertNo}`,
          Author: 'Halal Food Authority Ltd',
          Subject: `Halal Certification for Store ID ${safeStoreId}`,
          Keywords: `HFA, Halal Certificate, KFC, ${safeCertNo}, ${safeStoreId}`,
          Creator: 'HFA KFC Certification System',
          Producer: 'Halal Food Authority Ltd'
        }
      });

      const chunks = [];
      doc.on('data', (chunk) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const pageW = 595;
      const hfaGreen = '#1b7a43';

      // 1. Official 300-DPI HFA Certificate Background Template at exact coordinates
      doc.image(TEMPLATE_PATH, 33.14, 28.5, {
        width: 533.11,
        height: 770.7
      });

      // 2. Certificate No (centered, Times-Roman 10.5pt, exact baseline ~234.21 => top ~224.8)
      doc.font('Times-Roman').fontSize(10.5);
      const certLabel = 'Certificate No: ';
      const certW = doc.widthOfString(certLabel) + doc.widthOfString(safeCertNo);
      const certX = (pageW - certW) / 2;
      doc.fillColor(hfaGreen).text(certLabel, certX, 224.8, { continued: true, lineBreak: false });
      doc.fillColor('#111111').text(safeCertNo, { lineBreak: false });

      // 3. Date Of Issue & Date Of Expiry (centered, Times-Roman 10.5pt, exact baseline ~254.49 => top ~245.1)
      const issueLabel = 'Date Of Issue: ';
      const expiryLabel = 'Date Of Expiry: ';
      const dateGap = '       ';
      const datesW =
        doc.widthOfString(issueLabel) +
        doc.widthOfString(safeIssue) +
        doc.widthOfString(dateGap) +
        doc.widthOfString(expiryLabel) +
        doc.widthOfString(safeExpiry);
      const datesX = (pageW - datesW) / 2;
      doc.fillColor(hfaGreen).text(issueLabel, datesX, 245.1, { continued: true, lineBreak: false });
      doc.fillColor('#111111').text(safeIssue + dateGap, { continued: true, lineBreak: false });
      doc.fillColor(hfaGreen).text(expiryLabel, { continued: true, lineBreak: false });
      doc.fillColor('#111111').text(safeExpiry, { lineBreak: false });

      // 4. Store Details Table (exact official coordinates: x=62.69 labels, x=139.0 values, right edge=532.3)
      const tableLeft = 62.69;
      const tableRight = 532.3;
      const valX = 139.0;
      const valWidth = tableRight - valX;
      let currentY = 373.5;

      const rows = [
        ['Company Name:', safeCompany],
        ['Store Address:', safeAddress],
        ['Store ID No:', safeStoreId]
      ];

      doc.font('Helvetica').fontSize(9.6).fillColor('#111111');
      for (const [label, value] of rows) {
        const valHeight = doc.heightOfString(value || ' ', { width: valWidth });
        const rowH = Math.max(11.5, valHeight);
        doc.text(label, tableLeft, currentY, { width: 75, lineBreak: false });
        doc.text(value, valX, currentY, { width: valWidth });

        const lineY = currentY + rowH + 1.5;
        doc
          .lineWidth(0.7)
          .strokeColor('#2c332d')
          .moveTo(tableLeft, lineY)
          .lineTo(tableRight, lineY)
          .stroke();

        currentY = lineY + 2.2;
      }

      // 5. Auto-Generated Unique QR Code at exact official placement (x=50.52, y=722.71, 46.36 x 46.36 pt)
      doc.rect(49.5, 721.7, 48.4, 48.4).fill('#ffffff');
      doc.image(qrBuffer, 50.52, 722.71, {
        width: 46.36,
        height: 46.36
      });

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}
