const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const {
  MAX_APK_SIZE_BYTES,
  APK_MIME_TYPE,
  getRiderAppRelease,
  uploadRiderApk,
  resolveRiderApkDownloadTarget,
} = require('../services/riderApp.service');

const CHUNK_TMP_ROOT = path.join(os.tmpdir(), 'teffes-apk-chunks');
const MAX_SINGLE_CHUNK_BYTES = 2 * 1024 * 1024; // 2 MB cap per chunk request

const apkUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_APK_SIZE_BYTES,
    files: 1,
  },
  fileFilter: (req, file, cb) => {
    const name = String(file.originalname || '').toLowerCase();
    if (!name.endsWith('.apk')) {
      const err = new Error('Only Android .apk files are allowed.');
      err.statusCode = 400;
      return cb(err, false);
    }
    cb(null, true);
  },
}).single('apk');

const chunkUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_SINGLE_CHUNK_BYTES,
    files: 1,
  },
}).single('chunk');

const ensureChunkDir = (dirPath) => {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
};

const cleanupStaleChunkSessions = () => {
  try {
    if (!fs.existsSync(CHUNK_TMP_ROOT)) return;
    const cutoff = Date.now() - 30 * 60 * 1000;
    for (const entry of fs.readdirSync(CHUNK_TMP_ROOT)) {
      const fullPath = path.join(CHUNK_TMP_ROOT, entry);
      try {
        const stat = fs.statSync(fullPath);
        if (stat.isDirectory() && stat.mtimeMs < cutoff) {
          fs.rmSync(fullPath, { recursive: true, force: true });
        }
      } catch (_) {}
    }
  } catch (_) {}
};

const getSafeSessionDir = (uploadId) => {
  const cleanId = String(uploadId || '').trim();
  if (!/^[a-f0-9]{24,48}$/.test(cleanId)) {
    return null;
  }
  const dir = path.resolve(CHUNK_TMP_ROOT, cleanId);
  const root = path.resolve(CHUNK_TMP_ROOT);
  if (!dir.startsWith(root + path.sep)) {
    return null;
  }
  return dir;
};

const formatReleaseResponse = (release) => {
  if (!release) return null;
  return {
    version: release.version || '',
    versionCode: release.versionCode || 1,
    releaseNotes: release.releaseNotes || '',
    fileName: release.fileName || 'Teffes-Rider.apk',
    originalFileName: release.originalFileName || '',
    fileSizeBytes: Number(release.fileSizeBytes) || 0,
    downloadUrl: release.downloadUrl || '',
    downloadPath: '/api/rider-app/download',
    provider: release.provider || 'firebase',
    updatedAt: release.updatedAt || null,
    updatedBy: release.updatedBy || null,
  };
};

/**
 * Multer wrapper for APK uploads so size/extension errors return clean JSON status codes.
 */
const handleApkMultipart = (req, res, next) => {
  apkUpload(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({
        success: false,
        message: 'APK file is too large. Maximum allowed size is 120 MB.',
      });
    }
    return res.status(err.statusCode || 400).json({
      success: false,
      message: err.message || 'Invalid APK upload request.',
    });
  });
};

/**
 * GET /api/super-admin/rider-app  &  GET /api/store-admin/rider-app
 */
const getRiderAppMetadata = async (req, res, next) => {
  try {
    const release = await getRiderAppRelease();
    res.status(200).json({
      success: true,
      release: formatReleaseResponse(release),
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/super-admin/rider-app
 * Super Admin only: upload initial APK or replace existing APK.
 */
const uploadRiderAppRelease = async (req, res, next) => {
  try {
    const previous = await getRiderAppRelease();
    const { version, versionCode, releaseNotes } = req.body || {};

    const saved = await uploadRiderApk({
      file: req.file,
      version,
      versionCode,
      releaseNotes,
      adminUser: req.user,
    });

    res.status(200).json({
      success: true,
      message: previous
        ? `Rider APK updated to v${saved.version}`
        : `Rider APK v${saved.version} uploaded successfully`,
      release: formatReleaseResponse(saved),
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/rider-app/download
 * Public permanent download link for riders (always serves latest published APK).
 */
const downloadRiderAppApk = async (req, res, next) => {
  try {
    const target = await resolveRiderApkDownloadTarget();
    if (!target) {
      return res.status(404).json({
        success: false,
        message: 'Rider APK has not been uploaded yet. Please contact Super Admin.',
      });
    }

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');

    if (target.mode === 'local') {
      res.setHeader('Content-Type', APK_MIME_TYPE);
      return res.download(target.filePath, target.downloadFileName);
    }

    return res.redirect(302, target.url);
  } catch (error) {
    next(error);
  }
};

const handleChunkMultipart = (req, res, next) => {
  chunkUpload(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({
        success: false,
        message: 'Upload chunk exceeded 2 MB limit.',
      });
    }
    return res.status(err.statusCode || 400).json({
      success: false,
      message: err.message || 'Invalid APK chunk upload.',
    });
  });
};

/**
 * POST /api/super-admin/rider-app/chunk-init
 * Start a chunked Rider APK upload session (prevents Nginx/proxy 413 payload limits).
 */
const initRiderApkChunkUpload = async (req, res, next) => {
  try {
    const { fileName, fileSizeBytes, totalChunks, version, versionCode, releaseNotes } = req.body || {};

    const cleanName = String(fileName || '').trim();
    if (!cleanName.toLowerCase().endsWith('.apk')) {
      return res.status(400).json({ success: false, message: 'Only valid Android .apk files are allowed.' });
    }

    const totalSize = Number(fileSizeBytes);
    if (!Number.isFinite(totalSize) || totalSize <= 0 || totalSize > MAX_APK_SIZE_BYTES) {
      return res.status(400).json({ success: false, message: 'APK file size must be between 1 byte and 120 MB.' });
    }

    const parsedChunks = Number(totalChunks);
    if (!Number.isInteger(parsedChunks) || parsedChunks < 1 || parsedChunks > 400) {
      return res.status(400).json({ success: false, message: 'Invalid chunk count for APK upload.' });
    }

    const cleanVersion = String(version || '').trim().replace(/^v/i, '');
    if (!cleanVersion || cleanVersion.length > 40) {
      return res.status(400).json({ success: false, message: 'App version is required (max 40 characters).' });
    }

    cleanupStaleChunkSessions();
    ensureChunkDir(CHUNK_TMP_ROOT);

    const uploadId = crypto.randomBytes(16).toString('hex');
    const sessionDir = getSafeSessionDir(uploadId);
    ensureChunkDir(sessionDir);

    fs.writeFileSync(
      path.join(sessionDir, 'meta.json'),
      JSON.stringify({
        uploadId,
        fileName: cleanName,
        fileSizeBytes: totalSize,
        totalChunks: parsedChunks,
        version: cleanVersion,
        versionCode: versionCode ?? null,
        releaseNotes: String(releaseNotes || '').trim().slice(0, 500),
        createdAt: Date.now(),
      })
    );

    res.status(200).json({ success: true, uploadId });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/super-admin/rider-app/chunk
 * Receive a single binary APK chunk.
 */
const uploadRiderApkChunk = async (req, res, next) => {
  try {
    const { uploadId, chunkIndex } = req.body || {};
    const sessionDir = getSafeSessionDir(uploadId);
    if (!sessionDir || !fs.existsSync(path.join(sessionDir, 'meta.json'))) {
      return res.status(404).json({ success: false, message: 'Upload session not found or expired. Please try again.' });
    }

    if (!req.file || !Buffer.isBuffer(req.file.buffer) || req.file.buffer.length === 0) {
      return res.status(400).json({ success: false, message: 'Missing APK chunk binary data.' });
    }

    const meta = JSON.parse(fs.readFileSync(path.join(sessionDir, 'meta.json'), 'utf8'));
    const idx = Number(chunkIndex);
    if (!Number.isInteger(idx) || idx < 0 || idx >= meta.totalChunks) {
      return res.status(400).json({ success: false, message: 'Invalid chunk index.' });
    }

    fs.writeFileSync(path.join(sessionDir, `chunk_${idx}.part`), req.file.buffer);
    res.status(200).json({ success: true, chunkIndex: idx });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/super-admin/rider-app/chunk-complete
 * Assemble uploaded chunks, validate APK, publish to Storage/Firestore, and clean temp chunks.
 */
const completeRiderApkChunkUpload = async (req, res, next) => {
  const { uploadId } = req.body || {};
  const sessionDir = getSafeSessionDir(uploadId);

  try {
    if (!sessionDir || !fs.existsSync(path.join(sessionDir, 'meta.json'))) {
      return res.status(404).json({ success: false, message: 'Upload session not found or expired. Please try again.' });
    }

    const meta = JSON.parse(fs.readFileSync(path.join(sessionDir, 'meta.json'), 'utf8'));
    const parts = [];
    let assembledBytes = 0;

    for (let i = 0; i < meta.totalChunks; i++) {
      const partPath = path.join(sessionDir, `chunk_${i}.part`);
      if (!fs.existsSync(partPath)) {
        return res.status(400).json({
          success: false,
          message: `Upload incomplete (missing part ${i + 1} of ${meta.totalChunks}). Please try again.`,
        });
      }
      const partBuf = fs.readFileSync(partPath);
      assembledBytes += partBuf.length;
      if (assembledBytes > MAX_APK_SIZE_BYTES) {
        return res.status(413).json({ success: false, message: 'Assembled APK exceeds 120 MB limit.' });
      }
      parts.push(partBuf);
    }

    const fullBuffer = Buffer.concat(parts, assembledBytes);
    const previous = await getRiderAppRelease();
    const saved = await uploadRiderApk({
      file: {
        originalname: meta.fileName,
        buffer: fullBuffer,
      },
      version: meta.version,
      versionCode: meta.versionCode,
      releaseNotes: meta.releaseNotes,
      adminUser: req.user,
    });

    res.status(200).json({
      success: true,
      message: previous
        ? `Rider APK updated to v${saved.version}`
        : `Rider APK v${saved.version} uploaded successfully`,
      release: formatReleaseResponse(saved),
    });
  } catch (error) {
    next(error);
  } finally {
    if (sessionDir && fs.existsSync(sessionDir)) {
      try {
        fs.rmSync(sessionDir, { recursive: true, force: true });
      } catch (_) {}
    }
  }
};

module.exports = {
  handleApkMultipart,
  handleChunkMultipart,
  getRiderAppMetadata,
  uploadRiderAppRelease,
  initRiderApkChunkUpload,
  uploadRiderApkChunk,
  completeRiderApkChunkUpload,
  downloadRiderAppApk,
  formatReleaseResponse,
};
