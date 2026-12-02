/**
 * Cloudinary Media & Document Management Service
 *
 * Supports:
 * - Signed direct upload parameters (SHA-1 signature) for profile avatars, event albums, and CV PDFs
 * - Server-side base64/URL upload to Cloudinary REST API (`https://api.cloudinary.com/v1_1/{cloud}/auto/upload`)
 * - Automatic image resize/crop transformation URLs for avatars & thumbnails
 */

const crypto = require('crypto');

const MAX_UPLOADS = 30;

class CloudinaryService {
  constructor() {
    this.uploads = [];
  }

  getConfig() {
    const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || '').trim();
    const apiKey = (process.env.CLOUDINARY_API_KEY || '').trim();
    const apiSecret = (process.env.CLOUDINARY_API_SECRET || '').trim();
    const folder = (process.env.CLOUDINARY_FOLDER || 'alumnisphere').trim();

    return {
      cloudName,
      apiKey,
      apiSecret,
      folder,
      configured: Boolean(cloudName && apiKey && apiSecret)
    };
  }

  getPublicConfig() {
    const cfg = this.getConfig();
    return {
      provider: 'Cloudinary API',
      configured: cfg.configured,
      cloudName: cfg.cloudName || null,
      defaultFolder: cfg.folder,
      supportedTypes: ['Profile Avatar (JPG/PNG/WebP)', 'Event Album Photo', 'Graduate CV (PDF)']
    };
  }

  /**
   * Generate a Cloudinary SHA-1 signature for signed uploads
   * @param {Object} params
   */
  signParams(params, apiSecret) {
    const sorted = Object.keys(params)
      .filter((k) => params[k] !== undefined && params[k] !== null && params[k] !== '')
      .sort()
      .map((k) => `${k}=${params[k]}`)
      .join('&');

    return crypto.createHash('sha1').update(`${sorted}${apiSecret}`).digest('hex');
  }

  /**
   * Return signed client-side upload payload for browser direct uploads
   */
  generateUploadSignature({ folder, assetType = 'avatar' } = {}) {
    const cfg = this.getConfig();
    const timestamp = Math.floor(Date.now() / 1000);
    const targetFolder = `${cfg.folder}/${folder || assetType}`;

    if (!cfg.configured) {
      return {
        configured: false,
        simulated: true,
        timestamp,
        folder: targetFolder,
        note: 'Add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET to .env to enable live signed Cloudinary uploads.'
      };
    }

    const paramsToSign = { folder: targetFolder, timestamp };
    const signature = this.signParams(paramsToSign, cfg.apiSecret);

    return {
      configured: true,
      simulated: false,
      cloudName: cfg.cloudName,
      apiKey: cfg.apiKey,
      timestamp,
      folder: targetFolder,
      signature,
      uploadEndpoint: `https://api.cloudinary.com/v1_1/${cfg.cloudName}/auto/upload`
    };
  }

  /**
   * Upload a base64 Data URI or remote URL (avatar, event photo, or CV PDF) via Cloudinary REST API
   */
  async uploadAsset({ file, fileName = 'upload', assetType = 'avatar', userId = null } = {}) {
    if (!file || !String(file).trim()) {
      const err = new Error('File payload ("file" as base64 Data URI or URL) is required.');
      err.statusCode = 400;
      throw err;
    }

    const cfg = this.getConfig();
    const safeType = ['avatar', 'event_album', 'cv_pdf'].includes(assetType) ? assetType : 'avatar';
    const folder = `${cfg.folder}/${safeType}`;
    const isPdf = safeType === 'cv_pdf' || String(file).startsWith('data:application/pdf') || String(fileName).toLowerCase().endsWith('.pdf');
    const resourceType = isPdf ? 'raw' : 'auto';

    if (!cfg.configured) {
      const publicId = `${folder}/${Date.now()}_${String(fileName).replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const record = {
        id: `cld_${Date.now()}`,
        simulated: true,
        assetType: safeType,
        fileName,
        publicId,
        format: isPdf ? 'pdf' : 'png',
        secureUrl: `https://res.cloudinary.com/demo/${isPdf ? 'raw' : 'image'}/upload/${publicId}`,
        optimizedUrl: isPdf
          ? `https://res.cloudinary.com/demo/raw/upload/${publicId}`
          : `https://res.cloudinary.com/demo/image/upload/c_fill,w_256,h_256,q_auto,f_auto/${publicId}`,
        userId,
        uploadedAt: new Date().toISOString(),
        note: 'Simulated locally — set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET in .env for live cloud storage.'
      };
      this.uploads.unshift(record);
      if (this.uploads.length > MAX_UPLOADS) this.uploads.length = MAX_UPLOADS;
      return { success: true, asset: record };
    }

    const timestamp = Math.floor(Date.now() / 1000);
    const signature = this.signParams({ folder, timestamp }, cfg.apiSecret);

    const form = new FormData();
    form.append('file', String(file).trim());
    form.append('api_key', cfg.apiKey);
    form.append('timestamp', String(timestamp));
    form.append('folder', folder);
    form.append('signature', signature);

    const res = await fetch(`https://api.cloudinary.com/v1_1/${cfg.cloudName}/${resourceType}/upload`, {
      method: 'POST',
      body: form
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error?.message || `Cloudinary upload failed (HTTP ${res.status})`);
      err.statusCode = res.status;
      throw err;
    }

    const optimizedUrl = isPdf
      ? data.secure_url
      : data.secure_url.replace('/upload/', '/upload/c_fill,w_256,h_256,q_auto,f_auto/');

    const record = {
      id: data.asset_id || `cld_${Date.now()}`,
      simulated: false,
      assetType: safeType,
      fileName,
      publicId: data.public_id,
      format: data.format,
      bytes: data.bytes,
      secureUrl: data.secure_url,
      optimizedUrl,
      userId,
      uploadedAt: data.created_at || new Date().toISOString()
    };

    this.uploads.unshift(record);
    if (this.uploads.length > MAX_UPLOADS) this.uploads.length = MAX_UPLOADS;
    return { success: true, asset: record };
  }

  listUploads() {
    return [...this.uploads];
  }
}

const cloudinaryService = new CloudinaryService();

module.exports = cloudinaryService;
module.exports.CloudinaryService = CloudinaryService;
