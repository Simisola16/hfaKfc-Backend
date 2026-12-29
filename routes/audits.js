import express from 'express';
import mongoose from 'mongoose';
import Audit from '../models/Audit.js';
import Store from '../models/Store.js';
import { sendAzureEmail, buildOutcomeSheetEmailHtml } from '../utils/azureMailer.js';
import { sendPushToAuditor } from '../utils/pushService.js';
import { sortByNewestDate } from '../utils/dateSort.js';

const router = express.Router();

// GET all audits with search and filtering
router.get('/', async (req, res) => {
  try {
    const { category, auditor, session, search, page = 1, limit = 50 } = req.query;
    const query = {};

    if (category && category !== 'ALL') {
      query.category = category;
    }

    if (auditor && auditor !== 'ALL') {
      query.auditor = auditor;
    }

    if (session && session !== 'ALL') {
      query.session = session;
    }

    if (search) {
      query.$or = [
        { storeName: { $regex: search, $options: 'i' } },
        { branchCode: { $regex: search, $options: 'i' } },
        { franchisee: { $regex: search, $options: 'i' } },
        { auditor: { $regex: search, $options: 'i' } }
      ];
    }

    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.max(1, Number(limit) || 50);
    const skip = (pageNum - 1) * limitNum;

    const allMatching = await Audit.find(query).lean();
    const sorted = sortByNewestDate(
      allMatching,
      a => a.auditDate,
      a => a.timeOut || a.timeIn
    );
    const total = sorted.length;
    const audits = sorted.slice(skip, skip + limitNum);

    res.json({
      success: true,
      data: audits,
      pagination: {
        total,
        page: pageNum,
        limit: limitNum,
        pages: Math.ceil(total / limitNum)
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET single audit
router.get('/:id', async (req, res) => {
  try {
    const audit = await Audit.findById(req.params.id);
    if (!audit) return res.status(404).json({ success: false, error: 'Audit not found' });
    res.json({ success: true, data: audit });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST record new audit
router.post('/', async (req, res) => {
  try {
    const audit = new Audit(req.body);
    await audit.save();

    // Update store's lastAuditDate and status
    const storeStatus = audit.category === 'Passed' ? 'Passed' :
                        audit.category === 'L3 Critical Fail' ? 'Critical Fail' : 'Under Review';

    await Store.updateOne(
      { $or: [{ branchCode: audit.branchCode }, { name: audit.storeName }] },
      {
        $set: {
          lastAuditDate: audit.auditDate,
          status: storeStatus,
          halalCertified: audit.category === 'Passed'
        }
      }
    );

    res.status(201).json({ success: true, data: audit });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// PATCH/PUT update full audit (used by kfc-auditor for products, checklist, outcome sheet)
const updateAuditHandler = async (req, res) => {
  try {
    const { _id, id, createdAt, updatedAt, __v, ...safeBody } = req.body || {};
    const paramId = String(req.params.id || '').trim();
    const filter = mongoose.Types.ObjectId.isValid(paramId)
      ? { _id: paramId }
      : { $or: [{ appId: paramId }, { legacyId: Number(paramId) || -1 }] };

    const audit = await Audit.findOneAndUpdate(
      filter,
      { $set: safeBody },
      { new: true }
    );
    if (!audit) return res.status(404).json({ success: false, error: 'Audit not found' });

    if (audit.category) {
      const storeStatus =
        audit.category === 'Passed'
          ? 'Passed'
          : audit.category === 'L3 Critical Fail'
          ? 'Critical Fail'
          : 'Under Review';

      await Store.updateOne(
        { $or: [{ branchCode: audit.branchCode }, { name: audit.storeName }] },
        {
          $set: {
            lastAuditDate: audit.auditDate,
            status: storeStatus,
            halalCertified: audit.category === 'Passed'
          }
        }
      );
    }

    res.json({ success: true, data: audit });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
};

router.put('/:id', updateAuditHandler);
router.patch('/:id', updateAuditHandler);

// PATCH change audit category (Approve to Passed, move to Review, flag Other Fail, flag L3)
router.patch('/:id/category', async (req, res) => {
  try {
    const { category, adminDecisionReason, adminJudgedBy, adminJudgedAt } = req.body;
    const updateFields = { category };
    if (typeof adminDecisionReason === 'string') {
      updateFields.adminDecisionReason = adminDecisionReason;
    }
    if (typeof adminJudgedBy === 'string') {
      updateFields.adminJudgedBy = adminJudgedBy;
    }
    if (typeof adminJudgedAt === 'string') {
      updateFields.adminJudgedAt = adminJudgedAt;
    }

    const audit = await Audit.findByIdAndUpdate(
      req.params.id,
      { $set: updateFields },
      { new: true }
    );

    if (audit) {
      const storeStatus = category === 'Passed' ? 'Passed' :
                          category === 'L3 Critical Fail' ? 'Critical Fail' : 'Under Review';

      await Store.updateOne(
        { $or: [{ branchCode: audit.branchCode }, { name: audit.storeName }] },
        {
          $set: {
            status: storeStatus,
            halalCertified: category === 'Passed'
          }
        }
      );

      if (audit.auditor) {
        sendPushToAuditor(audit.auditor, {
          title: 'HFA Audit Decision Updated',
          body: `${audit.storeName} has been updated to "${category}".`,
          url: '/audit-list',
          tag: `audit-status-${audit._id}`
        }).catch(() => {});
      }
    }

    res.json({ success: true, data: audit });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// POST share audit outcome sheet via Microsoft Azure Graph Email
router.post('/:id/share', async (req, res) => {
  try {
    const { email, recipientType = 'Recipient', recipientName = '', sharedBy = 'HFA Admin', message = '' } = req.body || {};
    const cleanEmail = String(email || '').trim();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ success: false, error: 'A valid recipient email address is required.' });
    }

    const paramId = String(req.params.id || '').trim();
    const filter = mongoose.Types.ObjectId.isValid(paramId)
      ? { _id: paramId }
      : { $or: [{ appId: paramId }, { legacyId: Number(paramId) || -1 }] };

    const audit = await Audit.findOne(filter);
    if (!audit) {
      return res.status(404).json({ success: false, error: 'Audit not found.' });
    }

    const html = buildOutcomeSheetEmailHtml(audit.toObject(), {
      recipientName: recipientName || recipientType,
      message,
      sharedBy
    });

    const subject = `HFA KFC Audit Outcome Sheet — ${audit.storeName} (${audit.branchCode || audit.storeId || ''})`;
    await sendAzureEmail({ to: cleanEmail, subject, html });

    const shareEntry = {
      id: `share-${Date.now()}`,
      recipientType,
      recipient: recipientName ? `${recipientName} (${cleanEmail})` : cleanEmail,
      email: cleanEmail,
      sharedBy,
      sharedAt: new Date().toLocaleString(),
      status: 'Emailed'
    };

    audit.shareHistory = [shareEntry, ...(Array.isArray(audit.shareHistory) ? audit.shareHistory : [])];
    await audit.save();

    res.json({ success: true, data: audit, shareEntry });
  } catch (err) {
    console.error('Share audit email error:', err.message);
    res.status(500).json({ success: false, error: err.message || 'Failed to send outcome sheet email.' });
  }
});

// DELETE single audit
router.delete('/:id', async (req, res) => {
  try {
    const paramId = String(req.params.id || '').trim();
    const filter = mongoose.Types.ObjectId.isValid(paramId)
      ? { _id: paramId }
      : { $or: [{ appId: paramId }, { legacyId: Number(paramId) || -1 }] };

    const deleted = await Audit.findOneAndDelete(filter);
    if (!deleted) {
      return res.status(404).json({ success: false, error: 'Audit not found' });
    }
    res.json({ success: true, data: deleted });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

export default router;

