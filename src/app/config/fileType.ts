/**
 * Works out what an uploaded file really is from its first bytes ("magic numbers"), instead of
 * trusting the name or the type the browser claims. Only the formats MediNova accepts are known.
 */
export type FileKind = "pdf" | "jpeg" | "png" | "webp";

export const IMAGE_KINDS: readonly FileKind[] = ["jpeg", "png", "webp"];
export const DOCUMENT_KINDS: readonly FileKind[] = ["pdf", "jpeg", "png", "webp"];

const startsWith = (buffer: Buffer, bytes: number[], offset = 0) =>
    buffer.length >= offset + bytes.length && bytes.every((byte, i) => buffer[offset + i] === byte);

const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));

export const detectFileKind = (buffer: Buffer): FileKind | null => {
    if (startsWith(buffer, ascii("%PDF-"))) return "pdf";
    if (startsWith(buffer, [0xff, 0xd8, 0xff])) return "jpeg";
    if (startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
    if (startsWith(buffer, ascii("RIFF")) && startsWith(buffer, ascii("WEBP"), 8)) return "webp";
    return null;
};

/**
 * PDFs that run code or open other programs when viewed. A medical report never needs these.
 * (Only checks what is readable without unpacking; it is an extra layer, not a virus scan.)
 */
const RISKY_PDF_MARKERS = ["/JavaScript", "/Launch", "/EmbeddedFile"];

export const pdfHasActiveContent = (buffer: Buffer) => {
    const text = buffer.toString("latin1");
    return RISKY_PDF_MARKERS.some((marker) => text.includes(marker));
};

/** The reason a file is refused, or null when it is acceptable. */
export const checkUploadedFile = (buffer: Buffer, allowed: readonly FileKind[]): "empty" | "type" | "active" | null => {
    if (buffer.length === 0) return "empty";
    const kind = detectFileKind(buffer);
    if (!kind || !allowed.includes(kind)) return "type";
    if (kind === "pdf" && pdfHasActiveContent(buffer)) return "active";
    return null;
};
