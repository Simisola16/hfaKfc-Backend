import mongoose from 'mongoose';

const requestSchema = new mongoose.Schema({
  branchCode: { type: String, default: '' },
  storeName: { type: String, default: '' },
  address: { type: String, default: '' },
  postcode: { type: String, default: '' },
  franchisee: { type: String, default: '' },
  contactPerson: { type: String, default: '' },
  contactEmail: { type: String, default: '' },
  contactPhone: { type: String, default: '' },
  companyAddress: { type: String, default: '' },
  manufacturingAddress: { type: String, default: '' },
  requestType: { type: String, default: 'Store Halal Conversion' },
  categoryTab: { type: String, default: '' },
  productName: { type: String, default: '' },
  productCategory: { type: String, default: '' },
  supplier: { type: String, default: '' },
  productCode: { type: String, default: '' },
  code: { type: String, default: '' },
  manufacturer: { type: String, default: '' },
  siteEcCode: { type: String, default: '' },
  files: [{ type: String }],
  attachments: [{
    name: { type: String, default: '' },
    url: { type: String, default: '' }
  }],
  notes: { type: String, default: '' },
  source: { type: String, default: 'KFC HQ' },
  requestedByUsername: { type: String, default: '' },
  requestedByName: { type: String, default: '' },
  requestedByEmail: { type: String, default: '' },
  status: { type: String, default: 'Pending' },
  date: { type: String, default: '' },
  openingDate: { type: String, default: '' },
  closingDate: { type: String, default: '' },
  hfaLogsheetId: { type: String, default: '' },
  hfaLogsheetRef: { type: String, default: '' },
  hfaLogsheetStatus: { type: String, default: '' },
  hfaSyncedAt: { type: Date, default: null }
}, {
  timestamps: true
});

export default mongoose.models.Request || mongoose.model('Request', requestSchema);
