"use strict";

const multer = require("multer");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const uuidv4 = () => crypto.randomUUID();

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

// MySkin middleware/upload.js. Files go to uploads/<tenantId>/<folder>/, so one shop's
// files are never mixed with another's; the saved URL is /uploads/<tenantId>/<folder>/<file>.
function makeStorage(folder) {
  return multer.diskStorage({
    destination: (req, _file, cb) => {
      const dest = path.join(__dirname, "../uploads", String(req.tenantId || "platform"), folder);
      ensureDir(dest);
      cb(null, dest);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      cb(null, uuidv4() + ext);
    },
  });
}

/** Public URL of an uploaded file (MySkin used /uploads/<folder>/<file>). */
function uploadedUrl(req, folder) {
  return `/uploads/${req.tenantId || "platform"}/${folder}/${req.file.filename}`;
}

const IMAGE_MIME = ["image/jpeg", "image/png", "image/webp", "image/gif"];

const imageFilter = (_req, file, cb) => {
  const allowed = [".jpg", ".jpeg", ".png", ".webp", ".gif"];
  const ext = path.extname(file.originalname).toLowerCase();
  if (allowed.includes(ext) && IMAGE_MIME.includes(file.mimetype)) return cb(null, true);
  cb(Object.assign(new Error("Only image files are allowed (jpg, jpeg, png, webp, gif)"), { statusCode: 400 }), false);
};

// After saving, the bytes must really decode as an image (extension and MIME type are
// client-supplied). Anything else is deleted and rejected.
const REAL_FORMATS = ["jpeg", "png", "webp", "gif"];
const verifiedImage = (handler) => (req, res, next) => {
  handler(req, res, async (err) => {
    if (err || !req.file) return next(err);
    try {
      const sharp = require("sharp");
      const meta = await sharp(req.file.path).metadata();
      if (!REAL_FORMATS.includes(meta.format)) throw new Error("unsupported format");
      next();
    } catch (_) {
      fs.unlink(req.file.path, () => {});
      const bad = new Error("The file is not a valid image");
      bad.statusCode = 400;
      next(bad);
    }
  });
};

const uploadProductImage = multer({
  storage: makeStorage("products"),
  fileFilter: imageFilter,
  limits: { fileSize: 5 * 1024 * 1024 },
}).single("image");

const uploadCategoryImage = multer({
  storage: makeStorage("categories"),
  fileFilter: imageFilter,
  limits: { fileSize: 5 * 1024 * 1024 },
}).single("image");

const uploadBrandLogo = multer({
  storage: makeStorage("brands"),
  fileFilter: imageFilter,
  limits: { fileSize: 2 * 1024 * 1024 },
}).single("image");

const uploadBannerImage = multer({
  storage: makeStorage("banners"),
  fileFilter: imageFilter,
  limits: { fileSize: 5 * 1024 * 1024 },
}).single("image");

const uploadReviewImage = multer({
  storage: makeStorage("reviews"),
  fileFilter: imageFilter,
  limits: { fileSize: 4 * 1024 * 1024 },
}).single("image");

const uploadTenantImage = multer({
  storage: makeStorage("branding"),
  fileFilter: imageFilter,
  limits: { fileSize: 2 * 1024 * 1024 },
}).single("image");

const xlsxFilter = (_req, file, cb) => {
  const ext = path.extname(file.originalname).toLowerCase();
  if ([".xlsx", ".xls"].includes(ext)) return cb(null, true);
  cb(Object.assign(new Error("Only .xlsx or .xls files are allowed"), { statusCode: 400 }), false);
};

const xlsxUpload = multer({
  storage: multer.memoryStorage(),
  fileFilter: xlsxFilter,
  limits: { fileSize: 10 * 1024 * 1024 },
}).single("file");

// The extension is client-supplied; the bytes must be a ZIP (.xlsx) or OLE2 (.xls) container.
const XLSX_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const XLS_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const uploadProductXlsx = (req, res, next) => {
  xlsxUpload(req, res, (err) => {
    if (err || !req.file) return next(err);
    const head = req.file.buffer.subarray(0, 8);
    if (head.subarray(0, 4).equals(XLSX_MAGIC) || head.equals(XLS_MAGIC)) return next();
    next(Object.assign(new Error("The file is not a valid Excel workbook"), { statusCode: 400 }));
  });
};

module.exports = {
  uploadedUrl,
  uploadProductImage: verifiedImage(uploadProductImage),
  uploadCategoryImage: verifiedImage(uploadCategoryImage),
  uploadBrandLogo: verifiedImage(uploadBrandLogo),
  uploadBannerImage: verifiedImage(uploadBannerImage),
  uploadReviewImage: verifiedImage(uploadReviewImage),
  uploadTenantImage: verifiedImage(uploadTenantImage),
  uploadProductXlsx,
};
