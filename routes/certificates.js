import express from 'express';
import crypto from 'crypto';
import mongoose from 'mongoose';
import Certificate from '../models/Certificate.js';
import {
  buildCertificateS3Key,
  generateProtectedCertificatePdf
} from '../utils/certgenerator.js';
import { uploadBufferToS3, getObjectStreamFromS3 } from '../utils/s3Service.js';

const router = express.Router();

function getBackendBaseUrl(req) {
  const configured = String(process.env.PUBLIC_API_URL || '').trim().replace(/\/+$/, '');
  if (configured) return configured;
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'https';
  return `${proto}://${req.get('host')}`;
}

function validateCertPayload(body = {}) {
  const certificateNo = String(body.certificateNo || '').trim();
  const dateOfIssue = String(body.dateOfIssue || '').trim();
  const dateOfExpiry = String(body.dateOfExpiry || '').trim();
  const companyName = String(body.companyName || '').trim();
  const storeAddress = String(body.storeAddress || '').trim();
  const storeIdNo = String(body.storeIdNo || '').trim();

  if (!certificateNo || !dateOfIssue || !dateOfExpiry || !companyName || !storeAddress || !storeIdNo) {
    return {
      error:
        'All 6 fields (Certificate No, Date Of Issue, Date Of Expiry, Company Name, Store Address, Store ID No) are required.'
    };
  }

  return {
    certificateNo,
    dateOfIssue,
    dateOfExpiry,
    companyName,
    storeAddress,
    storeIdNo,
    issuedBy: String(body.issuedBy || 'HFA Admin').trim()
  };
}

/**
 * POST /api/certificates/generate
 * Generates a protected A4 HFA Halal Certificate PDF with an auto-generated unique QR code
 * pointing to our backend (/api/certificates/verify/:token), uploads the PDF to private AWS S3,
 * and saves the record so scanning the QR streams the protected PDF directly from our backend.
 */
router.post('/generate', async (req, res) => {
  try {
    const parsed = validateCertPayload(req.body);
    if (parsed.error) {
      return res.status(400).json({ success: false, error: parsed.error });
    }

    const uniqueToken = crypto.randomBytes(6).toString('hex').toUpperCase();
    const s3Key = buildCertificateS3Key({
      certificateNo: parsed.certificateNo,
      storeIdNo: parsed.storeIdNo,
      uniqueToken
    });

    // QR code & PDF link always point to our backend (private S3 bucket is never exposed publicly)
    const verifyUrl = `${getBackendBaseUrl(req)}/api/certificates/verify/${uniqueToken}`;

    // 1. Generate edit-protected PDF with the unique backend verification URL encoded in the QR code
    const pdfBuffer = await generateProtectedCertificatePdf({
      ...parsed,
      qrUrl: verifyUrl
    });

    const downloadName = `HFA-Halal-Certificate-${parsed.storeIdNo.replace(/[^a-zA-Z0-9_-]+/g, '')}.pdf`;

    // 2. Upload protected PDF to private AWS S3 bucket
    const uploaded = await uploadBufferToS3({
      buffer: pdfBuffer,
      originalName: downloadName,
      contentType: 'application/pdf',
      folder: 'certificates',
      customKey: s3Key,
      contentDisposition: `inline; filename="${downloadName}"`
    });

    // 3. Persist certificate record in MongoDB
    let savedRecord = {
      ...parsed,
      uniqueToken,
      s3Key: uploaded.key,
      pdfUrl: verifyUrl,
      qrUrl: verifyUrl,
      sizeKB: uploaded.sizeKB,
      protected: true,
      createdAt: new Date().toISOString()
    };

    if (mongoose.connection.readyState === 1) {
      const doc = await Certificate.create({
        ...parsed,
        uniqueToken,
        s3Key: uploaded.key,
        pdfUrl: verifyUrl,
        qrUrl: verifyUrl,
        sizeKB: uploaded.sizeKB,
        protected: true
      });
      savedRecord = doc.toObject();
    }

    res.status(201).json({
      success: true,
      data: savedRecord
    });
  } catch (err) {
    console.error('Certificate generation error:', err);
    res.status(500).json({
      success: false,
      error: err.message || 'Failed to generate certificate PDF.'
    });
  }
});

/**
 * POST /api/certificates/generate-bulk
 * Generates official certificate PDFs for a batch of stores, uploads each to private AWS S3,
 * and saves records to MongoDB. Designed to be called in batches from the admin UI.
 */
router.post('/generate-bulk', async (req, res) => {
  try {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (items.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'At least one store item is required for bulk certificate generation.'
      });
    }

    const baseUrl = getBackendBaseUrl(req);
    const issuedBy = String(req.body?.issuedBy || 'HFA Admin').trim();
    const generated = [];
    const failed = [];

    for (const rawItem of items) {
      const parsed = validateCertPayload({ ...rawItem, issuedBy: rawItem.issuedBy || issuedBy });
      if (parsed.error) {
        failed.push({
          storeIdNo: rawItem?.storeIdNo || '',
          certificateNo: rawItem?.certificateNo || '',
          error: parsed.error
        });
        continue;
      }

      try {
        const uniqueToken = crypto.randomBytes(6).toString('hex').toUpperCase();
        const s3Key = buildCertificateS3Key({
          certificateNo: parsed.certificateNo,
          storeIdNo: parsed.storeIdNo,
          uniqueToken
        });
        const verifyUrl = `${baseUrl}/api/certificates/verify/${uniqueToken}`;

        const pdfBuffer = await generateProtectedCertificatePdf({
          ...parsed,
          qrUrl: verifyUrl
        });

        const downloadName = `HFA-Halal-Certificate-${parsed.storeIdNo.replace(/[^a-zA-Z0-9_-]+/g, '')}.pdf`;

        const uploaded = await uploadBufferToS3({
          buffer: pdfBuffer,
          originalName: downloadName,
          contentType: 'application/pdf',
          folder: 'certificates',
          customKey: s3Key,
          contentDisposition: `inline; filename="${downloadName}"`
        });

        let savedRecord = {
          ...parsed,
          uniqueToken,
          s3Key: uploaded.key,
          pdfUrl: verifyUrl,
          qrUrl: verifyUrl,
          sizeKB: uploaded.sizeKB,
          protected: true,
          createdAt: new Date().toISOString()
        };

        if (mongoose.connection.readyState === 1) {
          const doc = await Certificate.create({
            ...parsed,
            uniqueToken,
            s3Key: uploaded.key,
            pdfUrl: verifyUrl,
            qrUrl: verifyUrl,
            sizeKB: uploaded.sizeKB,
            protected: true
          });
          savedRecord = doc.toObject();
        }

        generated.push(savedRecord);
      } catch (itemErr) {
        failed.push({
          storeIdNo: parsed.storeIdNo,
          certificateNo: parsed.certificateNo,
          error: itemErr.message || 'Failed to generate certificate.'
        });
      }
    }

    res.status(201).json({
      success: true,
      data: {
        generatedCount: generated.length,
        failedCount: failed.length,
        generated,
        failed
      }
    });
  } catch (err) {
    console.error('Bulk certificate generation error:', err);
    res.status(500).json({
      success: false,
      error: err.message || 'Failed to generate certificates.'
    });
  }
});

/**
 * POST /api/certificates/preview
 * Generates and streams a protected PDF directly without storing to S3.
 */
router.post('/preview', async (req, res) => {
  try {
    const parsed = validateCertPayload(req.body);
    if (parsed.error) {
      return res.status(400).json({ success: false, error: parsed.error });
    }

    const previewUrl =
      req.body.qrUrl || `${getBackendBaseUrl(req)}/api/certificates/verify/PREVIEW`;

    const pdfBuffer = await generateProtectedCertificatePdf({
      ...parsed,
      qrUrl: previewUrl
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="HFA-Certificate-${parsed.storeIdNo}.pdf"`
    );
    res.send(pdfBuffer);
  } catch (err) {
    console.error('Certificate preview error:', err);
    res.status(500).json({ success: false, error: err.message || 'Failed to preview certificate.' });
  }
});

/**
 * GET /api/certificates
 * List issued certificates (optionally filtered by storeIdNo)
 */
router.get('/', async (req, res) => {
  try {
    if (mongoose.connection.readyState !== 1) {
      return res.json({ success: true, data: [] });
    }
    const filter = {};
    if (req.query.storeIdNo) {
      filter.storeIdNo = String(req.query.storeIdNo).trim();
    }
    const list = await Certificate.find(filter).sort({ createdAt: -1 }).limit(100).lean();
    const base = getBackendBaseUrl(req);
    const normalized = list.map((c) => {
      const backendUrl = `${base}/api/certificates/verify/${c.uniqueToken}`;
      return {
        ...c,
        pdfUrl: backendUrl,
        qrUrl: backendUrl
      };
    });
    res.json({ success: true, data: normalized });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET /api/certificates/verify/:token
 * Streams the protected certificate PDF directly from private AWS S3 through our backend.
 */
router.get('/verify/:token', async (req, res) => {
  try {
    const token = String(req.params.token || '').trim().toUpperCase();
    if (!token || mongoose.connection.readyState !== 1) {
      return res.status(404).json({ success: false, error: 'Certificate not found.' });
    }

    const cert = await Certificate.findOne({ uniqueToken: token }).lean();
    if (!cert?.s3Key) {
      return res.status(404).json({ success: false, error: 'Certificate not found.' });
    }

    const { body, contentType, contentLength } = await getObjectStreamFromS3(cert.s3Key);
    const safeStore = String(cert.storeIdNo || 'store').replace(/[^a-zA-Z0-9_-]+/g, '');

    res.setHeader('Content-Type', contentType || 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="HFA-Halal-Certificate-${safeStore}.pdf"`);
    res.setHeader('Cache-Control', 'private, max-age=300');
    if (contentLength) {
      res.setHeader('Content-Length', String(contentLength));
    }

    body.on('error', (streamErr) => {
      console.error('S3 PDF stream error:', streamErr);
      if (!res.headersSent) {
        res.status(500).json({ success: false, error: 'Failed to load certificate PDF.' });
      } else {
        res.end();
      }
    });

    return body.pipe(res);
  } catch (err) {
    console.error('Certificate verify error:', err);
    return res.status(500).json({ success: false, error: 'Unable to load certificate PDF.' });
  }
});

export default router;
