import mongoose from 'mongoose';

const certificateSchema = new mongoose.Schema(
  {
    certificateNo: { type: String, required: true, trim: true },
    dateOfIssue: { type: String, required: true, trim: true },
    dateOfExpiry: { type: String, required: true, trim: true },
    companyName: { type: String, required: true, trim: true },
    storeAddress: { type: String, required: true, trim: true },
    storeIdNo: { type: String, required: true, trim: true, index: true },
    uniqueToken: { type: String, required: true, unique: true, index: true },
    s3Key: { type: String, required: true },
    pdfUrl: { type: String, required: true },
    qrUrl: { type: String, required: true },
    sizeKB: { type: Number, default: 0 },
    protected: { type: Boolean, default: true },
    issuedBy: { type: String, default: 'HFA Admin' }
  },
  { timestamps: true }
);

export default mongoose.model('Certificate', certificateSchema);
