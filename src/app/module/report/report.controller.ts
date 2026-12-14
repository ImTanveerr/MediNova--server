import { Request, Response } from "express";
import status from "http-status";
import { catchAsync } from "../../shared/catchAsync";
import { sendResponse } from "../../shared/sendResponse";
import { ReportService } from "./report.service";

type RangeQuery = { from?: string; to?: string };

const sendCsv = (res: Response, { filename, csv }: { filename: string; csv: string }) => {
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    // BOM so Excel opens names in Bangla and other scripts correctly.
    res.status(status.OK).send("\uFEFF" + csv);
};

export const ReportController = {
    getReport: catchAsync(async (req: Request, res: Response) =>
        sendResponse(res, { success: true, httpStatusCode: status.OK, message: "Report", data: await ReportService.getReport(req.query as RangeQuery) })),
    exportAppointments: catchAsync(async (req: Request, res: Response) => sendCsv(res, await ReportService.exportAppointments(req.query as RangeQuery))),
    exportPayments: catchAsync(async (req: Request, res: Response) => sendCsv(res, await ReportService.exportPayments(req.query as RangeQuery))),
};
