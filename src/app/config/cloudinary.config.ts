import { v2 as cloudinary, UploadApiResponse } from "cloudinary";
import status from "http-status";
import AppError from "../errors/AppError";
import { envVars } from "./env";
import { logger } from "../lib/logger";
import { isConnectionError, withRetry } from "../utils/resilience";

cloudinary.config({
    cloud_name: envVars.CLOUDINARY.CLOUDINARY_CLOUD_NAME,
    api_key: envVars.CLOUDINARY.CLOUDINARY_API_KEY,
    api_secret: envVars.CLOUDINARY.CLOUDINARY_API_SECRET,
})

/** Per-request limit for uploads and deletes; a 10 MB report uploads well within it. */
export const CLOUDINARY_TIMEOUT_MS = 60_000;

/** Cloudinary couldn't be reached, timed out or had a server error: safe to repeat, since every
 *  upload uses a fixed public id with overwrite, and deleting twice is harmless. */
export const isRetryableCloudinaryError = (error: unknown) => {
    const e = error as { http_code?: number; name?: string } | null;
    return isConnectionError(error) || (!!e && ((e.http_code ?? 0) >= 500 || e.name === "TimeoutError"));
};

/** Runs a Cloudinary call with up to 3 tries. */
export const cloudinaryWithRetry = <T>(fn: () => Promise<T>, label: string) =>
    withRetry(fn, { attempts: 3, isRetryable: isRetryableCloudinaryError, label });

/**
 * Uploads a generated PDF (invoice, prescription) as a "raw" file, so Cloudinary keeps it as-is.
 * Stored under ph-healthcare/<folder>/<name>.pdf; returns the upload result (secure_url is saved).
 */
export const uploadPdfToCloudinary = async (
    buffer: Buffer,
    folder: "invoices" | "prescriptions" | "discharge-summaries",
    name: string,
): Promise<UploadApiResponse> => {
    const safeName = name.toLowerCase().replace(/[^a-z0-9-]/g, "-");
    const publicId = `ph-healthcare/${folder}/${safeName}-${Date.now()}.pdf`;
    try {
        return await cloudinaryWithRetry(
            () => new Promise<UploadApiResponse>((resolve, reject) => {
                cloudinary.uploader.upload_stream(
                    { resource_type: "raw", public_id: publicId, overwrite: true, timeout: CLOUDINARY_TIMEOUT_MS },
                    (error, result) => (error || !result ? reject(error ?? new Error("Upload failed")) : resolve(result)),
                ).end(buffer);
            }),
            "Uploading a PDF",
        );
    } catch (error) {
        logger.error("PDF upload to Cloudinary failed", error);
        throw new AppError(status.INTERNAL_SERVER_ERROR, "Failed to upload PDF to Cloudinary");
    }
}

/**
 * Splits a Cloudinary delivery URL into its resource type and public id.
 * https://res.cloudinary.com/<cloud>/<image|raw|video>/upload/v123/<public_id>
 * Image public ids exclude the extension; raw public ids include it.
 */
export const parseCloudinaryUrl = (url: string) => {
    const match = url.match(/\/(image|raw|video)\/upload\/(?:[^/]+\/)*?v\d+\/(.+)$/);
    if (!match) return null;
    const resourceType = match[1] as "image" | "raw" | "video";
    const path = decodeURIComponent(match[2]);
    if (resourceType === "raw") return { resourceType, publicId: path, format: "" };
    const dot = path.lastIndexOf(".");
    return dot > 0
        ? { resourceType, publicId: path.slice(0, dot), format: path.slice(dot + 1) }
        : { resourceType, publicId: path, format: "" };
}

/**
 * A short-lived signed link that shows a stored PDF in the browser.
 * The account blocks plain PDF delivery ("Allow delivery of PDF and ZIP files" is off), which makes
 * the saved secure_url answer 401; Cloudinary's authenticated download API still serves the file,
 * inline, with this link.
 */
export const getSignedPdfViewUrl = (storedUrl: string, expiresInSeconds = 600) => {
    const parsed = parseCloudinaryUrl(storedUrl);
    if (!parsed) return null;
    return cloudinary.utils.private_download_url(parsed.publicId, parsed.format, {
        resource_type: parsed.resourceType,
        type: "upload",
        expires_at: Math.floor(Date.now() / 1000) + expiresInSeconds,
    });
}

export const deleteFileFromCloudinary = async (url : string) => {
    try {
        const parsed = parseCloudinaryUrl(url);
        if (parsed) {
            await cloudinaryWithRetry(
                () => cloudinary.uploader.destroy(parsed.publicId, { resource_type: parsed.resourceType }),
                "Deleting a file",
            );
            logger.debug(`Deleted ${parsed.publicId} from Cloudinary`);
        }
    } catch (error) {
        logger.error("Deleting a file from Cloudinary failed", error);
        throw new AppError(status.INTERNAL_SERVER_ERROR, "Failed to delete file from Cloudinary");
    }
}


export const cloudinaryUpload = cloudinary;
/**
 * A link that opens a stored file in the browser: PDFs (which this account won't serve publicly)
 * get a short-lived signed link, images their stored link. Null if the link isn't a Cloudinary file.
 */
export const getStoredFileViewUrl = (storedUrl: string) => {
    const parsed = parseCloudinaryUrl(storedUrl);
    if (!parsed) return null;
    const isPdf = parsed.resourceType === "raw" || parsed.format.toLowerCase() === "pdf";
    return isPdf ? getSignedPdfViewUrl(storedUrl) : storedUrl;
}
