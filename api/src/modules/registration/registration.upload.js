import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import multer from 'multer';
import { AppError } from '../../shared/errors.js';

export const UPLOAD_DIR = path.resolve('uploads/registration-proofs');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const EXT_BY_MIME = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) =>
    cb(null, `${crypto.randomUUID()}${EXT_BY_MIME[file.mimetype]}`),
});

const fileFilter = (req, file, cb) => {
  if (Object.prototype.hasOwnProperty.call(EXT_BY_MIME, file.mimetype)) return cb(null, true);
  cb(new AppError(400, 'INVALID_FILE_TYPE', 'Only JPEG, PNG, or WEBP images are allowed'));
};

export const registrationUpload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 5 * 1024 * 1024 },
});
