import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import crypto from 'crypto';

function getS3Client() {
  const region = process.env.AWS_REGION || 'eu-west-2';
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID;
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY;

  if (!accessKeyId || !secretAccessKey) {
    throw new Error('AWS S3 credentials are not configured in environment variables.');
  }

  return new S3Client({
    region,
    credentials: { accessKeyId, secretAccessKey }
  });
}

function sanitizeFilename(name = 'file') {
  return String(name)
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 120);
}

/**
 * Upload a Buffer to AWS S3 and return public HTTPS URL & metadata.
 */
export async function uploadBufferToS3({
  buffer,
  originalName = 'upload.bin',
  contentType = 'application/octet-stream',
  folder = 'general',
  customKey = '',
  contentDisposition = ''
}) {
  const bucket = process.env.AWS_S3_BUCKET_NAME;
  const region = process.env.AWS_REGION || 'eu-west-2';
  if (!bucket) {
    throw new Error('AWS_S3_BUCKET_NAME is not configured.');
  }

  const safeFolder = String(folder || 'general').replace(/[^a-zA-Z0-9/_-]/g, '');
  const uniquePrefix = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const safeName = sanitizeFilename(originalName);
  const key = customKey
    ? String(customKey).replace(/^\/+/, '')
    : `kfc-portal/${safeFolder}/${uniquePrefix}-${safeName}`;

  const client = getS3Client();
  const putParams = {
    Bucket: bucket,
    Key: key,
    Body: buffer,
    ContentType: contentType
  };
  if (contentDisposition) {
    putParams.ContentDisposition = contentDisposition;
  }

  await client.send(new PutObjectCommand(putParams));

  const url = `https://${bucket}.s3.${region}.amazonaws.com/${key}`;
  return {
    url,
    key,
    name: originalName,
    sizeKB: Math.max(1, Math.round(buffer.length / 1024)),
    contentType
  };
}

/**
 * Fetch a private object from AWS S3 as a Node Readable stream (server-side only).
 */
export async function getObjectStreamFromS3(key) {
  const bucket = process.env.AWS_S3_BUCKET_NAME;
  if (!bucket) {
    throw new Error('AWS_S3_BUCKET_NAME is not configured.');
  }
  const cleanKey = String(key || '').replace(/^\/+/, '');
  if (!cleanKey) {
    throw new Error('S3 object key is required.');
  }

  const client = getS3Client();
  const response = await client.send(
    new GetObjectCommand({
      Bucket: bucket,
      Key: cleanKey
    })
  );

  return {
    body: response.Body,
    contentType: response.ContentType || 'application/pdf',
    contentLength: response.ContentLength
  };
}
