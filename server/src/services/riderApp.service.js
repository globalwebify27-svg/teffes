const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { getStorage } = require('firebase-admin/storage');
const { isFirebaseReady, initFirebase } = require('../config/firebase');
const { getDoc, createDoc } = require('../lib/firestore');
const { uploadsDir } = require('./storageService');

const COLLECTION = 'site_settings';
const DOCUMENT_ID = 'rider_app_release';
const MAX_APK_SIZE_BYTES = 120 * 1024 * 1024; // 120 MB
const APK_MIME_TYPE = 'application/vnd.android.package-archive';

const riderUploadsDir = path.join(uploadsDir, 'rider-app');

const ensureRiderUploadsDir = () => {
  if (!fs.existsSync(riderUploadsDir)) {
    fs.mkdirSync(riderUploadsDir, { recursive: true });
  }
  return riderUploadsDir;
};

/**
 * Strip unsafe characters for download filenames while keeping semantic version readable.
 */
const sanitizeVersionForFilename = (version) => {
  const cleaned = String(version || '')
    .trim()
    .replace(/^v/i, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-');
  return cleaned.replace(/^-+|-+$/g, '') || 'latest';
};

/**
 * Validate Rider APK upload payload and binary signature before storage write.
 * @returns {{ valid: true, cleanVersion: string, resolvedVersionCode: number, cleanNotes: string, downloadFileName: string } | { valid: false, statusCode: number, message: string }}
 */
const validateRiderApkUpload = ({ file, version, versionCode, releaseNotes, previousRelease = null }) => {
  if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
    return { valid: false, statusCode: 400, message: 'Please select an .apk file to upload.' };
  }

  if (file.buffer.length > MAX_APK_SIZE_BYTES) {
    return { valid: false, statusCode: 413, message: 'APK file exceeds the 120 MB limit.' };
  }

  const originalName = String(file.originalname || '').trim();
  if (!originalName.toLowerCase().endsWith('.apk')) {
    return { valid: false, statusCode: 400, message: 'Only valid Android .apk files are allowed.' };
  }

  // Every valid Android .apk is a ZIP archive whose magic header starts with 'PK' (0x50 0x4B)
  if (file.buffer.length < 4 || file.buffer[0] !== 0x50 || file.buffer[1] !== 0x4b) {
    return { valid: false, statusCode: 400, message: 'Invalid APK file signature. Please upload an authentic signed .apk file.' };
  }

  const cleanVersion = String(version || '').trim().replace(/^v/i, '');
  if (!cleanVersion) {
    return { valid: false, statusCode: 400, message: 'App version is required (e.g. 1.2.0).' };
  }
  if (cleanVersion.length > 40) {
    return { valid: false, statusCode: 400, message: 'App version must be 40 characters or fewer.' };
  }

  let resolvedVersionCode;
  if (versionCode !== undefined && versionCode !== null && String(versionCode).trim() !== '') {
    const parsedCode = Number(versionCode);
    if (!Number.isInteger(parsedCode) || parsedCode < 1) {
      return { valid: false, statusCode: 400, message: 'Build code (versionCode) must be a positive whole number.' };
    }
    resolvedVersionCode = parsedCode;
  } else {
    const prevCode = Number(previousRelease?.versionCode);
    resolvedVersionCode = Number.isFinite(prevCode) && prevCode >= 1 ? Math.floor(prevCode) + 1 : 1;
  }

  const cleanNotes = String(releaseNotes || '').trim().slice(0, 500);
  const versionSlug = sanitizeVersionForFilename(cleanVersion);
  const downloadFileName = `Teffes-Rider-v${versionSlug}.apk`;

  return {
    valid: true,
    cleanVersion,
    resolvedVersionCode,
    cleanNotes,
    downloadFileName,
  };
};

const getBucketIfReady = () => {
  const firebaseApp = initFirebase();
  if (!firebaseApp || !isFirebaseReady()) return null;
  const rawBucket = process.env.FIREBASE_STORAGE_BUCKET || 'teffes-app.firebasestorage.app';
  const cleanBucketName = rawBucket.replace(/^gs:\/\//, '').trim();
  const bucket = getStorage(firebaseApp).bucket(cleanBucketName);
  return bucket && bucket.name ? bucket : null;
};

/**
 * Default binary uploader using Firebase Storage with local disk fallback.
 */
const storeApkBinary = async ({ fileBuffer, storagePath, downloadFileName, localFileName }) => {
  try {
    const bucket = getBucketIfReady();
    if (bucket) {
      const downloadToken = crypto.randomUUID();
      const bucketFile = bucket.file(storagePath);
      await bucketFile.save(fileBuffer, {
        metadata: {
          contentType: APK_MIME_TYPE,
          contentDisposition: `attachment; filename="${downloadFileName}"`,
          cacheControl: 'public, max-age=31536000',
          metadata: {
            firebaseStorageDownloadTokens: downloadToken,
          },
        },
      });

      const downloadUrl = `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(storagePath)}?alt=media&token=${downloadToken}`;
      return {
        provider: 'firebase',
        storagePath,
        downloadUrl,
      };
    }
  } catch (fbErr) {
    console.warn('[RiderAppService] Firebase Storage APK upload failed, falling back to local disk:', fbErr.message);
  }

  ensureRiderUploadsDir();
  const localPath = path.join(riderUploadsDir, localFileName);
  fs.writeFileSync(localPath, fileBuffer);

  const baseUrl = process.env.SERVER_URL || process.env.RENDER_EXTERNAL_URL || 'http://localhost:5000';
  return {
    provider: 'local',
    storagePath: path.join('rider-app', localFileName).replace(/\\/g, '/'),
    downloadUrl: `${baseUrl}/uploads/rider-app/${localFileName}`,
  };
};

/**
 * Best-effort deletion of a replaced APK object so old binaries do not accumulate.
 */
const cleanupPreviousApk = async (previousRelease) => {
  if (!previousRelease || !previousRelease.storagePath) return;

  if (previousRelease.provider === 'firebase') {
    try {
      const bucket = getBucketIfReady();
      if (bucket) {
        await bucket.file(previousRelease.storagePath).delete({ ignoreNotFound: true });
      }
    } catch (err) {
      console.warn('[RiderAppService] Failed to cleanup previous Firebase APK:', err.message);
    }
    return;
  }

  if (previousRelease.provider === 'local') {
    try {
      const candidate = path.resolve(uploadsDir, previousRelease.storagePath);
      const resolvedUploadsRoot = path.resolve(uploadsDir);
      if (candidate.startsWith(resolvedUploadsRoot + path.sep) && fs.existsSync(candidate)) {
        fs.unlinkSync(candidate);
      }
    } catch (err) {
      console.warn('[RiderAppService] Failed to cleanup previous local APK:', err.message);
    }
  }
};

/**
 * Get the current published Rider APK metadata (null if not uploaded yet).
 */
const getRiderAppRelease = async (deps = {}) => {
  const fetchDoc = deps.getDoc || getDoc;
  const doc = await fetchDoc(COLLECTION, DOCUMENT_ID);
  if (!doc || !doc.downloadUrl) {
    return null;
  }
  return doc;
};

/**
 * Upload or replace the current Rider APK and persist metadata in Firestore.
 * Supports dependency injection (`deps`) for deterministic unit/QA testing.
 */
const uploadRiderApk = async ({ file, version, versionCode, releaseNotes, adminUser }, deps = {}) => {
  const fetchRelease = deps.getRiderAppRelease || (() => getRiderAppRelease(deps));
  const persistDoc = deps.saveDoc || ((data) => createDoc(COLLECTION, DOCUMENT_ID, data, { overwrite: true }));
  const storeBinary = deps.storeApkBinary || storeApkBinary;
  const removeOldBinary = deps.cleanupPreviousApk || cleanupPreviousApk;

  const previous = await fetchRelease();
  const validation = validateRiderApkUpload({
    file,
    version,
    versionCode,
    releaseNotes,
    previousRelease: previous,
  });

  if (!validation.valid) {
    const err = new Error(validation.message);
    err.statusCode = validation.statusCode;
    throw err;
  }

  const versionSlug = sanitizeVersionForFilename(validation.cleanVersion);
  const uniqueSuffix = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const storagePath = `rider-app/teffes-rider-v${versionSlug}-${uniqueSuffix}.apk`;
  const localFileName = `teffes-rider-v${versionSlug}-${uniqueSuffix}.apk`;

  const stored = await storeBinary({
    fileBuffer: file.buffer,
    storagePath,
    downloadFileName: validation.downloadFileName,
    localFileName,
  });

  const payload = {
    version: validation.cleanVersion,
    versionCode: validation.resolvedVersionCode,
    releaseNotes: validation.cleanNotes,
    fileName: validation.downloadFileName,
    originalFileName: String(file.originalname || validation.downloadFileName),
    fileSizeBytes: file.buffer.length,
    downloadUrl: stored.downloadUrl,
    provider: stored.provider,
    storagePath: stored.storagePath,
    updatedAt: new Date().toISOString(),
    updatedBy: {
      id: String(adminUser?.id || adminUser?._id || ''),
      name: String(adminUser?.name || 'Super Admin'),
      email: String(adminUser?.email || ''),
    },
  };

  const saved = await persistDoc(payload);

  if (previous && previous.storagePath && previous.storagePath !== stored.storagePath) {
    try {
      await removeOldBinary(previous);
    } catch (cleanupErr) {
      console.warn('[RiderAppService] Non-fatal cleanup error after APK update:', cleanupErr.message);
    }
  }

  return saved || { id: DOCUMENT_ID, _id: DOCUMENT_ID, ...payload };
};

/**
 * Resolve how GET /api/rider-app/download should deliver the current APK.
 */
const resolveRiderApkDownloadTarget = async (deps = {}) => {
  const release = await getRiderAppRelease(deps);
  if (!release || !release.downloadUrl) {
    return null;
  }

  const downloadFileName = release.fileName || `Teffes-Rider-v${sanitizeVersionForFilename(release.version)}.apk`;

  if (release.provider === 'local' && release.storagePath) {
    const localPath = path.resolve(uploadsDir, release.storagePath);
    const resolvedUploadsRoot = path.resolve(uploadsDir);
    if (localPath.startsWith(resolvedUploadsRoot + path.sep) && fs.existsSync(localPath)) {
      return {
        mode: 'local',
        filePath: localPath,
        downloadFileName,
        release,
      };
    }
  }

  return {
    mode: 'redirect',
    url: release.downloadUrl,
    downloadFileName,
    release,
  };
};

module.exports = {
  COLLECTION,
  DOCUMENT_ID,
  MAX_APK_SIZE_BYTES,
  APK_MIME_TYPE,
  sanitizeVersionForFilename,
  validateRiderApkUpload,
  getRiderAppRelease,
  uploadRiderApk,
  resolveRiderApkDownloadTarget,
};
