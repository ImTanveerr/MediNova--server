import { Readable } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";

const cloud = vi.hoisted(() => ({ upload_stream: vi.fn(), deleteFile: vi.fn() }));
vi.mock("./cloudinary.config", () => ({
    cloudinaryUpload: { uploader: { upload_stream: cloud.upload_stream } },
    deleteFileFromCloudinary: cloud.deleteFile,
    cloudinaryWithRetry: <T>(fn: () => Promise<T>) => fn(),
    CLOUDINARY_TIMEOUT_MS: 60_000,
}));

const { checkUploadedFile, detectFileKind, DOCUMENT_KINDS, IMAGE_KINDS } = await import("./fileType");
const { verifiedCloudinaryStorage } = await import("./multer.config");

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]);
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0, 0, 0, 0]), Buffer.from("WEBPVP8 ")]);
const PDF = Buffer.from("%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n%%EOF");
const HTML = Buffer.from("<!doctype html><script>alert(1)</script>");
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

describe("working out a file's real type", () => {
    it("recognises PDF, JPG, PNG and WebP from their contents", () => {
        expect(detectFileKind(PDF)).toBe("pdf");
        expect(detectFileKind(JPEG)).toBe("jpeg");
        expect(detectFileKind(PNG)).toBe("png");
        expect(detectFileKind(WEBP)).toBe("webp");
    });

    it("doesn't recognise HTML or SVG, whatever the file is called", () => {
        expect(detectFileKind(HTML)).toBeNull();
        expect(detectFileKind(SVG)).toBeNull();
    });

    it("refuses empty files, wrong types and PDFs that run code", () => {
        expect(checkUploadedFile(Buffer.alloc(0), DOCUMENT_KINDS)).toBe("empty");
        expect(checkUploadedFile(HTML, DOCUMENT_KINDS)).toBe("type");
        expect(checkUploadedFile(PDF, IMAGE_KINDS)).toBe("type");
        expect(checkUploadedFile(Buffer.from("%PDF-1.7\n<< /OpenAction << /S /JavaScript /JS (app.alert(1)) >> >>"), DOCUMENT_KINDS)).toBe("active");
        expect(checkUploadedFile(Buffer.from("%PDF-1.7\n<< /S /Launch /F (cmd.exe) >>"), DOCUMENT_KINDS)).toBe("active");
        expect(checkUploadedFile(PDF, DOCUMENT_KINDS)).toBeNull();
        expect(checkUploadedFile(PNG, IMAGE_KINDS)).toBeNull();
    });
});

/** Runs one fake upload through the storage step and returns what multer would get back. */
const store = (contents: Buffer, opts: { fieldname?: string; allowed?: readonly string[]; maxBytes?: number } = {}) =>
    new Promise<{ error: (Error & { code?: string }) | null; info?: { path?: string } }>((resolve) => {
        const storage = verifiedCloudinaryStorage(() => (opts.allowed ?? DOCUMENT_KINDS) as never, opts.maxBytes ?? 1024);
        const file = { fieldname: opts.fieldname ?? "report", originalname: "Lab Report.pdf", mimetype: "application/pdf", stream: Readable.from([contents]) };
        storage._handleFile({} as never, file as never, (error, info) => resolve({ error: (error as Error) ?? null, info }));
    });

describe("storing an upload", () => {
    beforeEach(() => {
        cloud.upload_stream.mockImplementation((_options: unknown, done: (e: unknown, r: unknown) => void) => ({
            end: () => done(null, { secure_url: "https://res.cloudinary.com/x/image/upload/v1/ph-healthcare/pdfs/a.pdf", public_id: "ph-healthcare/pdfs/a", bytes: 10 }),
        }));
    });

    it("never sends a disguised file to Cloudinary", async () => {
        const result = await store(HTML);
        expect(result.error?.code).toBe("LIMIT_UNEXPECTED_FILE");
        expect(cloud.upload_stream).not.toHaveBeenCalled();
    });

    it("refuses a file over the size limit before uploading it", async () => {
        const result = await store(Buffer.concat([PDF, Buffer.alloc(2048)]));
        expect(result.error?.code).toBe("LIMIT_FILE_SIZE");
        expect(cloud.upload_stream).not.toHaveBeenCalled();
    });

    it("uploads a real PDF as an image-type asset (never raw or auto) and returns its address", async () => {
        const result = await store(PDF);
        expect(result.error).toBeNull();
        expect(result.info?.path).toContain("res.cloudinary.com");
        const options = cloud.upload_stream.mock.calls[0][0] as { resource_type: string; folder: string; public_id: string };
        expect(options.resource_type).toBe("image");
        expect(options.folder).toBe("ph-healthcare/pdfs");
        expect(options.public_id).toMatch(/^[0-9a-f]{16}-\d+-lab-report$/);
    });
});
