const normKey = (v) => String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');

export function isProductRequestDoc(reqDoc) {
  if (!reqDoc) return false;
  const catTab = String(reqDoc.categoryTab || '').trim().toLowerCase();
  const reqType = String(reqDoc.requestType || '').trim().toLowerCase();
  const prodName = String(reqDoc.productName || '').trim();
  return catTab === 'products' || /product|ingredient/i.test(reqType) || Boolean(prodName);
}

export function formatAddressWithPostcode(address, postcode) {
  const addr = String(address || '').trim();
  const pc = String(postcode || '').trim();
  if (!addr && !pc) return '';
  if (!addr) return pc;
  if (!pc) return addr;
  if (addr.toLowerCase().includes(pc.toLowerCase())) return addr;
  return `${addr}, ${pc}`;
}

export function parseStructuredNotes(rawNotes) {
  const raw = String(rawNotes || '').trim();
  if (!raw) return { manufacturer: '', siteEcCode: '', files: [], comment: '' };

  const segments = raw.split('|').map(s => s.trim()).filter(Boolean);
  let manufacturer = '';
  let siteEcCode = '';
  let files = [];
  const otherSegments = [];

  for (const seg of segments) {
    if (/^Manufacturer:/i.test(seg)) {
      manufacturer = seg.replace(/^Manufacturer:\s*/i, '').trim();
    } else if (/^Site EC Code:/i.test(seg)) {
      siteEcCode = seg.replace(/^Site EC Code:\s*/i, '').trim();
    } else if (/^Files:/i.test(seg)) {
      const fStr = seg.replace(/^Files:\s*/i, '').trim();
      files = fStr.split(',').map(s => s.trim()).filter(Boolean);
    } else {
      otherSegments.push(seg);
    }
  }

  return {
    manufacturer,
    siteEcCode,
    files,
    comment: otherSegments.join(' | ')
  };
}

const isPlaceholderPhone = (v) => {
  const s = String(v || '').replace(/\s+/g, '');
  return !s || s.length < 5;
};

const isGenericContact = (v) => {
  const s = normKey(v);
  return !s || s === 'operations lead' || s === 'n/a';
};

/**
 * Merge franchisee records (some legacy exports have multiple entries per franchise group).
 */
export function buildFranchiseDirectoryMap(franchisees = []) {
  const map = new Map();
  for (const f of franchisees) {
    const rawName = String(f?.name || f?.franchisee || '').trim();
    if (!rawName) continue;
    const key = normKey(rawName);
    const fullAddr = formatAddressWithPostcode(f.address, f.postcode);
    const existing = map.get(key);
    if (!existing) {
      map.set(key, {
        id: String(f._id || f.id || ''),
        name: rawName,
        companyAddress: fullAddr,
        contactPerson: String(f.contactPerson || '').trim(),
        email: String(f.email || '').trim(),
        phone: isPlaceholderPhone(f.phone) ? '' : String(f.phone || '').trim()
      });
    } else {
      if (!existing.companyAddress && fullAddr) existing.companyAddress = fullAddr;
      if (isGenericContact(existing.contactPerson) && !isGenericContact(f.contactPerson)) {
        existing.contactPerson = String(f.contactPerson || '').trim();
      }
      if (!existing.email && f.email) existing.email = String(f.email || '').trim();
      if (!existing.phone && !isPlaceholderPhone(f.phone)) {
        existing.phone = String(f.phone || '').trim();
      }
    }
  }
  return map;
}

export function isAcceptedProductRequestStatus(status) {
  const st = normKey(status);
  return st === 'accepted' || st === 'approved';
}

/**
 * Group KFC accepted/approved product requests by Franchise / Company so HFA Admin
 * can search only franchises with accepted product requests and pick any of their accepted products.
 */
export function buildRequestedFranchisesSummary({
  requests = [],
  franchisees = [],
  kfcUsers = [],
  includeCompleted = false
}) {
  const franMap = buildFranchiseDirectoryMap(franchisees);
  const userByNameOrUsername = new Map();
  for (const u of kfcUsers) {
    if (u?.username) userByNameOrUsername.set(normKey(u.username), u);
    if (u?.fullName) userByNameOrUsername.set(normKey(u.fullName), u);
  }

  const productReqs = requests.filter(r => (
    isProductRequestDoc(r) && isAcceptedProductRequestStatus(r.status)
  ));

  const groups = new Map();
  let totalCompletedProducts = 0;

  for (const r of productReqs) {
    const statusStr = String(r.status || 'Accepted').trim();
    const logsheetStatusLower = normKey(r.hfaLogsheetStatus);
    const isCompleted =
      logsheetStatusLower === 'completed' ||
      logsheetStatusLower === 'approved';

    if (isCompleted) totalCompletedProducts += 1;
    if (!includeCompleted && isCompleted) continue;

    const rawFranchise = String(r.franchisee || r.supplier || 'KFC Headquarters').trim();
    const fKey = normKey(rawFranchise) || 'kfc headquarters';
    const matchedFran = franMap.get(fKey) || null;
    const matchedUser =
      userByNameOrUsername.get(normKey(r.requestedByUsername)) ||
      userByNameOrUsername.get(normKey(r.requestedByName)) ||
      null;

    const canonicalName = matchedFran?.name || rawFranchise;
    const parsed = parseStructuredNotes(r.notes);
    const manufacturer = String(r.manufacturer || parsed.manufacturer || '').trim();
    const siteEcCode = String(r.siteEcCode || parsed.siteEcCode || '').trim();
    const reqCompanyAddress = String(
      r.companyAddress || formatAddressWithPostcode(r.address, r.postcode) || ''
    ).trim();
    const manufacturingAddress = String(
      r.manufacturingAddress ||
      ([manufacturer, siteEcCode].filter(Boolean).join(' — ')) ||
      ''
    ).trim();

    const fileSet = new Set([
      ...(Array.isArray(r.files) ? r.files.filter(Boolean).map(String) : []),
      ...parsed.files
    ]);

    const item = {
      requestId: String(r._id || r.id || ''),
      productName: String(r.productName || r.storeName || 'Requested Product').trim(),
      productCode: String(
        r.productCode ||
        r.code ||
        (r.branchCode && r.branchCode !== 'HQ-PROD' ? r.branchCode : '') ||
        ''
      ).trim(),
      referenceCode: String(r.code || '').trim(),
      productCategory: String(r.productCategory || 'Ambient').trim(),
      supplier: String(r.supplier || '').trim(),
      manufacturer,
      siteEcCode,
      companyAddress: reqCompanyAddress || matchedFran?.companyAddress || '',
      manufacturingAddress,
      contactPerson: String(
        r.contactPerson ||
        (!isGenericContact(matchedFran?.contactPerson) ? matchedFran?.contactPerson : '') ||
        r.requestedByName ||
        matchedUser?.fullName ||
        matchedFran?.contactPerson ||
        ''
      ).trim(),
      contactEmail: String(
        r.contactEmail ||
        r.requestedByEmail ||
        matchedFran?.email ||
        matchedUser?.email ||
        ''
      ).trim(),
      contactPhone: String(
        r.contactPhone ||
        matchedFran?.phone ||
        matchedUser?.phone ||
        ''
      ).trim(),
      notes: parsed.comment,
      rawNotes: String(r.notes || '').trim(),
      files: Array.from(fileSet),
      attachments: Array.isArray(r.attachments) ? r.attachments : [],
      status: statusStr,
      isCompleted,
      hfaLogsheetId: String(r.hfaLogsheetId || ''),
      hfaLogsheetRef: String(r.hfaLogsheetRef || ''),
      hfaLogsheetStatus: String(r.hfaLogsheetStatus || ''),
      requestedBy: String(r.requestedByName || r.requestedByUsername || r.source || 'KFC HQ').trim(),
      date: String(r.date || '').trim(),
      createdAt: r.createdAt || null
    };

    if (!groups.has(fKey)) {
      groups.set(fKey, {
        franchiseKey: fKey,
        franchiseId: matchedFran?.id || '',
        franchiseName: canonicalName,
        companyAddress: item.companyAddress || matchedFran?.companyAddress || '',
        contactPerson: item.contactPerson,
        contactEmail: item.contactEmail,
        contactPhone: item.contactPhone,
        latestCreatedAt: item.createdAt,
        products: [item]
      });
    } else {
      const grp = groups.get(fKey);
      grp.products.push(item);
      if (!grp.companyAddress && item.companyAddress) grp.companyAddress = item.companyAddress;
      if (isGenericContact(grp.contactPerson) && item.contactPerson) grp.contactPerson = item.contactPerson;
      if (!grp.contactEmail && item.contactEmail) grp.contactEmail = item.contactEmail;
      if (!grp.contactPhone && item.contactPhone) grp.contactPhone = item.contactPhone;
      if (item.createdAt && (!grp.latestCreatedAt || new Date(item.createdAt) > new Date(grp.latestCreatedAt))) {
        grp.latestCreatedAt = item.createdAt;
      }
    }
  }

  const franchises = Array.from(groups.values())
    .map(g => {
      g.products.sort((a, b) => {
        if (a.isCompleted !== b.isCompleted) return a.isCompleted ? 1 : -1;
        return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
      });
      return {
        ...g,
        totalProducts: g.products.length,
        pendingCount: g.products.filter(p => !p.isCompleted).length
      };
    })
    .sort((a, b) => {
      const diff = new Date(b.latestCreatedAt || 0) - new Date(a.latestCreatedAt || 0);
      if (diff !== 0) return diff;
      return a.franchiseName.localeCompare(b.franchiseName);
    });

  return {
    franchises,
    totalFranchises: franchises.length,
    totalProducts: franchises.reduce((sum, f) => sum + f.totalProducts, 0),
    totalCompletedProducts
  };
}
