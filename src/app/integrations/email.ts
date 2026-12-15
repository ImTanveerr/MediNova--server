/* eslint-disable @typescript-eslint/no-explicit-any */
import ejs from "ejs";
import status from "http-status";
import nodemailer from "nodemailer";
import fs from "fs";
import path from "path";
import { languageOfEmail } from "../lib/language";
import { envVars } from "../config/env";
import AppError from "../errors/AppError";
import { logger } from "../lib/logger";
import { isConnectionError, withRetry } from "../utils/resilience";

const transporter = nodemailer.createTransport({
    host : envVars.EMAIL_SENDER.SMTP_HOST,
    secure: true,
    auth: {
        user: envVars.EMAIL_SENDER.SMTP_USER,
        pass: envVars.EMAIL_SENDER.SMTP_PASS
    },
    port: Number(envVars.EMAIL_SENDER.SMTP_PORT),
    // Give up instead of hanging when the mail server is slow or unreachable.
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 30_000,
})

interface SendEmailOptions {
    to: string;
    subject: string;
    templateName: string;
    templateData: Record<string, any>;
    attachments?: {
        filename: string;
        content: Buffer | string;
        contentType: string;
    }[]
}

/** Bangla role names for the staff welcome email (templateData.role is the English label). */
const ROLE_BN: Record<string, string> = {
    Doctor: "ডাক্তার",
    Admin: "অ্যাডমিন",
    "Super admin": "সুপার অ্যাডমিন",
    Receptionist: "রিসেপশনিস্ট",
    Nurse: "নার্স",
    "Lab technician": "ল্যাব টেকনিশিয়ান",
    Pharmacist: "ফার্মাসিস্ট",
};

/** Subject lines for people who chose Bangla, built from the same data as the email. */
const BN_SUBJECTS: Record<string, (data: Record<string, any>) => string> = {
    appointmentConfirmation: (d) => `অ্যাপয়েন্টমেন্ট নিশ্চিত — সিরিয়াল #${d.tokenNumber ?? ""}`,
    appointmentCancelled: (d) => `${d.doctorName ?? "ডাক্তার"}-এর সঙ্গে আপনার অ্যাপয়েন্টমেন্ট বাতিল হয়েছে`,
    invoice: (d) => `পেমেন্ট নিশ্চিত ও ইনভয়েস — ${d.doctorName ?? ""}`,
    paymentRefunded: (d) => `${d.doctorName ?? ""}-এর সঙ্গে অ্যাপয়েন্টমেন্টের টাকা ফেরত`,
    prescription: (d) => `${d.doctorName ?? "ডাক্তার"} আপনার প্রেসক্রিপশন দিয়েছেন`,
    testInvoice: (d) => (d.refunded ? "আপনার পরীক্ষার পেমেন্ট ফেরত দেওয়া হয়েছে" : "আপনার পরীক্ষার পেমেন্ট সম্পন্ন — ইনভয়েস সংযুক্ত"),
    otp: (d) => (d.purpose === "reset" ? `${d.otp} — আপনার পাসওয়ার্ড রিসেট কোড` : `${d.otp} — আপনার যাচাই কোড`),
    staffWelcome: (d) => `আপনার ${d.appName ?? "MediNova"} ${ROLE_BN[d.role] ?? d.role} অ্যাকাউন্ট তৈরি`,
};

/**
 * The email in the recipient's language: people who chose Bangla on the site get templates/bn/
 * and a Bangla subject when one exists; everyone else gets the English one.
 */
const localized = async (templateName: string, to: string, subject: string, templateData: Record<string, any>) => {
    const bnPath = path.resolve(process.cwd(), `src/app/templates/bn/${templateName}.ejs`);
    if ((await languageOfEmail(to).catch(() => "en")) === "bn" && fs.existsSync(bnPath)) {
        return {
            templatePath: bnPath,
            subject: BN_SUBJECTS[templateName]?.(templateData) ?? subject,
            data: { ...templateData, roleBn: ROLE_BN[templateData.role] ?? templateData.role },
        };
    }
    return { templatePath: path.resolve(process.cwd(), `src/app/templates/${templateName}.ejs`), subject, data: templateData };
};

export const sendEmail = async ({subject: englishSubject, templateData, templateName, to, attachments} : SendEmailOptions) => {
    try {
        const { templatePath, subject, data } = await localized(templateName, to, englishSubject, templateData);

        const html = await ejs.renderFile(templatePath, data);

        // Retried only when the mail server couldn't be reached at all: then nothing was sent,
        // so trying again can't deliver the email twice.
        const info = await withRetry(
            () => transporter.sendMail({
                from: envVars.EMAIL_SENDER.SMTP_FROM,
                to : to,
                subject : subject,
                html : html,
                attachments: attachments?.map((attachment) => ({
                    filename: attachment.filename,
                    content: attachment.content,
                    contentType: attachment.contentType,
                }))
            }),
            { attempts: 3, isRetryable: isConnectionError, label: "Sending email" },
        )

        logger.info(`Email "${templateName}" sent`, { messageId: info.messageId });
    } catch (error : any) {
        logger.error(`Email "${templateName}" failed`, error);
        throw new AppError(status.INTERNAL_SERVER_ERROR, "Failed to send email");
    }
}