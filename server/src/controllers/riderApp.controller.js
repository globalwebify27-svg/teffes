const multer = require('multer');
const {
  MAX_APK_SIZE_BYTES,
  APK_MIME_TYPE,
  getRiderAppRelease,
  uploadRiderApk,
  resolveRiderApkDownloadTarget,
} = require('../services/riderApp.service');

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

module.exports = {
  handleApkMultipart,
  getRiderAppMetadata,
  uploadRiderAppRelease,
  downloadRiderAppApk,
  formatReleaseResponse,
};
