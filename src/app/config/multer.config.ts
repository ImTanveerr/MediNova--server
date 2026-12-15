import crypto from "node:crypto";
import multer, { StorageEngine } from "multer";
import { CLOUDINARY_TIMEOUT_MS, cloudinaryUpload, cloudinaryWithRetry, deleteFileFromCloudinary } from "./cloudinary.config";
import { checkUploadedFile, detectFileKind, DOCUMENT_KINDS, FileKind, IMAGE_KINDS } from "./fileType";

/**
 * Upload rules. Every file is read into memory (capped by the size limit), its real type is
 * checked from its contents, and only then is it sent to Cloudinary. A file whose contents
 * don't match an allowed type never leaves the server.
 */
export const PROFILE_PHOTO_MAX_BYTES = 2 * 1024 * 1024;
export const MEDICAL_REPORT_MAX_BYTES = 10 * 1024 * 1024;

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const DOCUMENT_TYPES = ["application/pdf", ...IMAGE_TYPES];

/** Multer error codes we reuse for "wrong kind of file". The message comes from each upload middleware. */
export const BAD_FILE_TYPE = "LIMIT_UNEXPECTED_FILE";

const safeName = (originalName: string) =>
    originalName
        .replace(/\.[^.]*$/, "")
        .toLowerCase()
        .replace(/\s+/g, "-")
        .replace(/[^a-z0-9-]/g, "")
        .slice(0, 60) || "file";

const uploadToCloudinary = (buffer: Buffer, kind: FileKind, originalName: string) => {
    // The id is fixed before the first try, so a retry overwrites instead of creating a copy.
    const publicId = `${crypto.randomBytes(8).toString("hex")}-${Date.now()}-${safeName(originalName)}`;
    return cloudinaryWithRetry(
        () => new Promise<{ secure_url: string; public_id: string; bytes: number }>((resolve, reject) => {
            cloudinaryUpload.uploader
                .upload_stream(
                    {
                        folder: `ph-healthcare/${kind === "pdf" ? "pdfs" : "images"}`,
                        public_id: publicId,
                        overwrite: true,
                        // Never "raw"/"auto": the content is already verified as a PDF or an image.
                        resource_type: "image",
                        timeout: CLOUDINARY_TIMEOUT_MS,
                    },
                    (error, result) => (error || !result ? reject(error ?? new Error("Upload failed")) : resolve(result)),
                )
                .end(buffer);
        }),
        "Uploading a file",
    );
};

export const verifiedCloudinaryStorage = (allowedFor: (field: string) => readonly FileKind[], maxBytes: number): StorageEngine => ({
    _handleFile(_req, file, callback) {
        const chunks: Buffer[] = [];
        let size = 0;
        let tooBig = false;

        file.stream.on("data", (chunk: Buffer) => {
            size += chunk.length;
            if (size > maxBytes) tooBig = true;
            else chunks.push(chunk);
        });
        file.stream.on("error", callback);
        file.stream.on("end", async () => {
            const stream = file.stream as typeof file.stream & { truncated?: boolean };
            if (tooBig || stream.truncated) return callback(new multer.MulterError("LIMIT_FILE_SIZE", file.fieldname));

            const buffer = Buffer.concat(chunks);
            const problem = checkUploadedFile(buffer, allowedFor(file.fieldname));
            if (problem) return callback(new multer.MulterError(BAD_FILE_TYPE, file.fieldname));

            try {
                const kind = detectFileKind(buffer) as FileKind;
                const result = await uploadToCloudinary(buffer, kind, file.originalname);
                // Same shape the rest of the code expects: file.path is the stored file's URL.
                callback(null, { path: result.secure_url, filename: result.public_id, size: result.bytes });
            } catch (error) {
                callback(error as Error);
            }
        });
    },
    _removeFile(_req, file, callback) {
        if (!file.path) return callback(null);
        deleteFileFromCloudinary(file.path).then(() => callback(null), () => callback(null));
    },
});

/** Quick early refusal based on the claimed type; the contents are checked again in storage. */
const claimedTypeFilter = (allowedFor: (field: string) => string[]): multer.Options["fileFilter"] =>
    (_req, file, callback) => {
        if (allowedFor(file.fieldname).includes(file.mimetype)) callback(null, true);
        else callback(new multer.MulterError(BAD_FILE_TYPE, file.fieldname));
    };

/** Profile photos and specialty icons: one JPG, PNG or WebP image, 2 MB at most. */
const imageUpload = multer({
    storage: verifiedCloudinaryStorage(() => IMAGE_KINDS, PROFILE_PHOTO_MAX_BYTES),
    limits: { fileSize: PROFILE_PHOTO_MAX_BYTES, files: 1, fields: 20 },
    fileFilter: claimedTypeFilter(() => IMAGE_TYPES),
});
export const profilePhotoUpload = imageUpload;
export const specialtyIconUpload = imageUpload;

/** Patient profile: an optional photo (image) and up to 5 medical reports (PDF or image), 10 MB each. */
export const patientFilesUpload = multer({
    storage: verifiedCloudinaryStorage(
        (field) => (field === "profilePhoto" ? IMAGE_KINDS : DOCUMENT_KINDS),
        MEDICAL_REPORT_MAX_BYTES,
    ),
    limits: { fileSize: MEDICAL_REPORT_MAX_BYTES, files: 6, fields: 20 },
    fileFilter: claimedTypeFilter((field) => (field === "profilePhoto" ? IMAGE_TYPES : DOCUMENT_TYPES)),
});

/** Lab reports for prescribed tests: one PDF or image, 10 MB at most. */
export const labReportUpload = multer({
    storage: verifiedCloudinaryStorage(() => DOCUMENT_KINDS, MEDICAL_REPORT_MAX_BYTES),
    limits: { fileSize: MEDICAL_REPORT_MAX_BYTES, files: 1, fields: 20 },
    fileFilter: claimedTypeFilter(() => DOCUMENT_TYPES),
});
