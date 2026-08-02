const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { prisma } = require('../config/db');

// Cache tenantId -> companyId to avoid database queries on every image upload
const tenantCompanyMap = new Map();

/**
 * Resolves companyId (slug) from either companyId or tenantId.
 */
async function resolveCompanyId(companyIdOrTenantId) {
  if (!companyIdOrTenantId) return 'default';
  
  const clean = String(companyIdOrTenantId).trim().toLowerCase();
  
  // If it's already a slug (not a uuid), return it
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clean);
  if (!isUuid && clean !== '') {
    return clean;
  }

  // If it's a UUID (tenantId), check cache first
  if (tenantCompanyMap.has(clean)) {
    return tenantCompanyMap.get(clean);
  }

  try {
    const tenant = await prisma.tenant.findUnique({
      where: { id: clean },
      select: { companyId: true }
    });
    if (tenant && tenant.companyId) {
      const slug = tenant.companyId.trim().toLowerCase();
      tenantCompanyMap.set(clean, slug);
      return slug;
    }
  } catch (err) {
    console.error('[UploadHelper] Error resolving tenant companyId:', err.message);
  }

  return clean || 'default';
}

/**
 * Saves a base64 image into the company's dedicated subfolder inside /uploads.
 * Returns the relative path /uploads/{companyId}/{filename}.
 */
async function saveBase64Image(base64Str, companyIdOrTenantId) {
  if (!base64Str || typeof base64Str !== 'string' || !base64Str.startsWith('data:image/')) {
    return base64Str;
  }

  try {
    const matches = base64Str.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);
    if (!matches || matches.length !== 3) {
      return base64Str;
    }

    const companyId = await resolveCompanyId(companyIdOrTenantId);

    const mimeType = matches[1];
    const base64Data = matches[2];
    const buffer = Buffer.from(base64Data, 'base64');

    // Generate MD5 checksum for duplicate protection and filename
    const hash = crypto.createHash('md5').update(buffer).digest('hex');

    // Detect format extension
    let extension = 'jpg';
    if (mimeType.includes('png')) extension = 'png';
    else if (mimeType.includes('gif')) extension = 'gif';
    else if (mimeType.includes('webp')) extension = 'webp';

    const filename = `${hash}.${extension}`;
    const companyUploadDir = path.join(__dirname, '../uploads', companyId);

    // Automatically provision tenant folder if missing
    if (!fs.existsSync(companyUploadDir)) {
      fs.mkdirSync(companyUploadDir, { recursive: true });
    }

    const filepath = path.join(companyUploadDir, filename);

    // Save physical image securely
    fs.writeFileSync(filepath, buffer);

    const relativeUrl = `/uploads/${companyId}/${filename}`;
    console.log(`[File Upload System] Image saved to path: ${relativeUrl} | ${buffer.length} bytes | MD5: ${hash}`);

    return relativeUrl;
  } catch (err) {
    console.error('[File Upload Error] Failed to persist file payload:', err);
    return base64Str;
  }
}

module.exports = {
  saveBase64Image,
  resolveCompanyId
};
