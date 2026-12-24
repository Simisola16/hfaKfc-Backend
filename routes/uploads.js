import express from 'express';
import multer from 'multer';
import { uploadBufferToS3 } from '../utils/s3Service.js';

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 } // 10 MB max
});

// POST /api/uploads — upload multipart file to AWS S3
router.post('/', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, error: 'No file provided.' });
    }
    const folder = req.body?.folder || req.query?.folder || 'attachments';
    const uploaded = await uploadBufferToS3({
      buffer: req.file.buffer,
      originalName: req.file.originalname,
      contentType: req.file.mimetype,
      folder
    });
    res.status(201).json({ success: true, data: uploaded });
  } catch (err) {
    console.error('S3 upload error:', err.message);
    res.status(500).json({ success: false, error: err.message || 'File upload failed.' });
  }
});

export default router;
