import crypto from 'crypto';
import express from 'express';
import Request from '../models/Request.js';
import Franchisee from '../models/Franchisee.js';
import KfcUser from '../models/KfcUser.js';
import Product from '../models/Product.js';
import {
  buildFranchiseDirectoryMap,
  buildRequestedFranchisesSummary,
  isProductRequestDoc
} from '../utils/productRequestsSummary.js';
import { sortByNewestDate } from '../utils/dateSort.js';

const router = express.Router();

function verifyHfaIntegrationKey(req, res, next) {
  const configuredSecret = (process.env.HFA_INTEGRATION_SECRET || '').trim();
  if (!configuredSecret) return next();
  const provided = String(req.headers['x-hfa-service-key'] || '').trim();
  const a = Buffer.from(provided);
  const b = Buffer.from(configuredSecret);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ success: false, error: 'Unauthorized HFA integration request' });
  }
  return next();
}

router.get('/', async (req, res) => {
  try {
    const rawRequests = await Request.find().lean();
    const requests = sortByNewestDate(rawRequests, r => r.requestDate || r.date);
    res.json({ success: true, data: requests });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Grouped list of ONLY franchises that have requested products (used by HFA Admin KFC Logsheet)
router.get('/product-requests-summary', verifyHfaIntegrationKey, async (req, res) => {
  try {
    const includeCompleted = req.query.includeCompleted === 'true' || req.query.includeCompleted === '1';
    const [requests, franchisees, kfcUsers] = await Promise.all([
      Request.find().sort({ createdAt: -1 }).lean(),
      Franchisee.find().lean(),
      KfcUser.find({}, '-password').lean()
    ]);

    const summary = buildRequestedFranchisesSummary({
      requests,
      franchisees,
      kfcUsers,
      includeCompleted
    });

    res.json({ success: true, ...summary });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post('/', async (req, res) => {
  try {
    const body = { ...(req.body || {}) };
    const isProdReq = isProductRequestDoc(body);

    if (isProdReq && !body.categoryTab) {
      body.categoryTab = 'products';
    }

    if (!body.franchisee?.trim()) {
      body.franchisee = body.supplier?.trim() || 'KFC Headquarters';
    } else {
      body.franchisee = body.franchisee.trim();
    }

    // Enrich missing contact/address metadata from Franchisee directory on product requests
    if (isProdReq && body.franchisee) {
      const allFrans = await Franchisee.find().lean();
      const franMap = buildFranchiseDirectoryMap(allFrans);
      const matched = franMap.get(body.franchisee.toLowerCase().replace(/\s+/g, ' ').trim());
      if (matched) {
        body.franchisee = matched.name;
        if (!body.companyAddress && !body.address && matched.companyAddress) {
          body.companyAddress = matched.companyAddress;
          body.address = matched.companyAddress;
        }
        if (!body.contactPerson && matched.contactPerson && matched.contactPerson.toLowerCase() !== 'operations lead') {
          body.contactPerson = matched.contactPerson;
        }
        if (!body.contactEmail && matched.email) {
          body.contactEmail = matched.email;
        }
        if (!body.contactPhone && matched.phone) {
          body.contactPhone = matched.phone;
        }
      }
    }

    const reqDoc = new Request(body);
    await reqDoc.save();
    res.status(201).json({ success: true, data: reqDoc });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// Sync logsheet status / completion back from HFA Admin Portal
router.patch('/hfa-sync', verifyHfaIntegrationKey, async (req, res) => {
  try {
    const {
      requestIds = [],
      logsheetId = '',
      logsheetRef = '',
      logsheetStatus = '',
      approvedProducts = []
    } = req.body || {};

    const ids = Array.isArray(requestIds) ? requestIds.map(String).filter(Boolean) : [];
    const normalizedLogsheetStatus = String(logsheetStatus || '').trim();
    const isCompleted = ['completed', 'approved'].includes(normalizedLogsheetStatus.toLowerCase());

    let updatedCount = 0;
    let addedProductsCount = 0;

    if (ids.length > 0) {
      const updateSet = {
        hfaLogsheetId: String(logsheetId || ''),
        hfaLogsheetRef: String(logsheetRef || ''),
        hfaLogsheetStatus: normalizedLogsheetStatus,
        hfaSyncedAt: new Date()
      };

      const result = await Request.updateMany(
        { _id: { $in: ids } },
        { $set: updateSet }
      );
      updatedCount = result.modifiedCount || 0;

      if (isCompleted) {
        await Request.updateMany(
          { _id: { $in: ids }, status: { $nin: ['Accepted', 'Approved'] } },
          { $set: { status: 'Accepted' } }
        );
      }

      if (isCompleted) {
        const linkedReqs = await Request.find({ _id: { $in: ids } }).lean();
        const todayLabel = new Date().toLocaleDateString('en-GB', {
          day: '2-digit',
          month: 'short',
          year: 'numeric'
        }).replace(/ /g, '-');

        for (const reqItem of linkedReqs) {
          const prodName = String(reqItem.productName || '').trim();
          if (!prodName) continue;
          const supplierName = String(reqItem.supplier || reqItem.franchisee || 'KFC Approved Supplier').trim();
          const codeStr = String(reqItem.productCode || reqItem.code || 'KFC').trim();

          const existing = await Product.findOne({
            name: { $regex: new RegExp(`^${prodName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') },
            supplier: { $regex: new RegExp(`^${supplierName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }
          }).lean();

          if (!existing) {
            const rawCat = String(reqItem.productCategory || 'Ambient').trim();
            const safeCat = ['Frozen', 'Chilled', 'Ambient'].includes(rawCat) ? rawCat : 'Ambient';
            await Product.create({
              name: prodName,
              supplier: supplierName,
              code: codeStr,
              category: safeCat,
              manufacturer: reqItem.manufacturer || 'Certified Facility',
              siteEcCode: reqItem.siteEcCode || '',
              status: 'Accepted',
              dateApproved: todayLabel,
              notes: `Approved via HFA KFC Logsheet #${logsheetRef || logsheetId}`,
              documents: Array.isArray(reqItem.files) ? reqItem.files : []
            });
            addedProductsCount += 1;
          }
        }
      }
    }

    res.json({
      success: true,
      data: {
        updatedCount,
        addedProductsCount,
        approvedProductsCount: Array.isArray(approvedProducts) ? approvedProducts.length : 0
      }
    });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

router.patch('/:id/status', async (req, res) => {
  try {
    const { status } = req.body;
    const updated = await Request.findByIdAndUpdate(req.params.id, { $set: { status } }, { new: true });
    res.json({ success: true, data: updated });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

export default router;
