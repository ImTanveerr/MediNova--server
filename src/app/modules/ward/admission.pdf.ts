import { clinicInfo, CONTENT_WIDTH, documentNumber, ensureSpace, fmtDate, fmtDateTime, label, PAGE, PDF_COLORS, PdfDoc, renderPdf } from "../../integrations/pdfDocument";

export interface IDischargeSummaryData {
    id: string;
    patient: { name: string; contactNumber: string | null };
    doctor: { name: string; designation: string; qualification: string };
    ward: string;
    bed: string;
    reason: string;
    admittedAt: Date;
    dischargedAt: Date;
    diagnosis: string | null;
    treatmentSummary: string | null;
    dischargeAdvice: string | null;
    followUpDate: Date | null;
}

const daysBetween = (from: Date, to: Date) => Math.max(1, Math.ceil((to.getTime() - from.getTime()) / 86_400_000));

const section = (doc: PdfDoc, title: string, body: string | null) => {
    ensureSpace(doc, 70);
    const y = doc.y + 10;
    doc.rect(PAGE.margin, y, 3, 14).fill(PDF_COLORS.brand);
    doc.font("Helvetica-Bold").fontSize(11).fillColor(PDF_COLORS.ink).text(title, PAGE.margin + 10, y + 1);
    doc.moveDown(0.4);
    doc.font("Helvetica").fontSize(10).fillColor(PDF_COLORS.ink)
        .text(body?.trim() || "Not recorded.", PAGE.margin, doc.y, { width: CONTENT_WIDTH, lineGap: 2 });
};

/** The discharge summary handed to the patient when they leave the ward. */
export const buildDischargeSummaryPdf = (data: IDischargeSummaryData) =>
    renderPdf(
        {
            title: `Discharge summary — ${data.patient.name}`,
            subject: "Discharge summary",
            footer: `${clinicInfo.name} · Discharge summary ${documentNumber("DS", data.dischargedAt, data.id)}`,
        },
        (doc) => {
            // Letterhead
            doc.rect(0, 0, PAGE.width, 86).fill(PDF_COLORS.brandDark);
            doc.font("Helvetica-Bold").fontSize(20).fillColor("#ffffff").text(clinicInfo.name, PAGE.margin, 26);
            doc.font("Helvetica").fontSize(9).fillColor("#ccfbf1").text(clinicInfo.tagline, PAGE.margin, 52);
            doc.font("Helvetica-Bold").fontSize(13).fillColor("#ffffff")
                .text("DISCHARGE SUMMARY", PAGE.margin, 30, { width: CONTENT_WIDTH, align: "right" });
            doc.font("Helvetica").fontSize(8.5).fillColor("#ccfbf1")
                .text(documentNumber("DS", data.dischargedAt, data.id), PAGE.margin, 50, { width: CONTENT_WIDTH, align: "right" });

            // Patient and stay
            const top = 110;
            const col = CONTENT_WIDTH / 3;
            const cells: [string, string][] = [
                ["Patient", data.patient.name],
                ["Contact", data.patient.contactNumber ?? "—"],
                ["Ward / bed", `${data.ward} · ${data.bed}`],
                ["Admitted", fmtDateTime(data.admittedAt)],
                ["Discharged", fmtDateTime(data.dischargedAt)],
                ["Length of stay", `${daysBetween(data.admittedAt, data.dischargedAt)} day(s)`],
            ];
            doc.roundedRect(PAGE.margin, top - 8, CONTENT_WIDTH, 92, 8).fill(PDF_COLORS.brandLight);
            cells.forEach(([k, v], i) => {
                const x = PAGE.margin + 12 + (i % 3) * col;
                const y = top + Math.floor(i / 3) * 40;
                label(doc, k, x, y, col - 20);
                doc.font("Helvetica-Bold").fontSize(10).fillColor(PDF_COLORS.ink).text(v, x, y + 12, { width: col - 20 });
            });
            doc.y = top + 96;

            section(doc, "Reason for admission", data.reason);
            section(doc, "Diagnosis", data.diagnosis);
            section(doc, "Treatment during the stay", data.treatmentSummary);
            section(doc, "Advice after discharge", data.dischargeAdvice);
            section(doc, "Follow-up", data.followUpDate ? `Please come back on ${fmtDate(data.followUpDate)}. Book a serial with your doctor in the app.` : "No follow-up visit was set.");

            // Signature
            ensureSpace(doc, 90);
            const sy = doc.y + 40;
            doc.moveTo(PAGE.width - PAGE.margin - 200, sy).lineTo(PAGE.width - PAGE.margin, sy).lineWidth(0.6).strokeColor(PDF_COLORS.line).stroke();
            doc.font("Helvetica-Bold").fontSize(10).fillColor(PDF_COLORS.ink)
                .text(/^dr\.?\s/i.test(data.doctor.name) ? data.doctor.name : `Dr. ${data.doctor.name}`, PAGE.width - PAGE.margin - 200, sy + 6, { width: 200, align: "right" });
            doc.font("Helvetica").fontSize(8.5).fillColor(PDF_COLORS.muted)
                .text(`${data.doctor.designation} · ${data.doctor.qualification}`, PAGE.width - PAGE.margin - 200, doc.y, { width: 200, align: "right" });
        },
    );
