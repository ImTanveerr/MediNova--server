/* eslint-disable @typescript-eslint/no-explicit-any */
import ejs from "ejs";
import status from "http-status";
import nodemailer from "nodemailer";
import path from "path";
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

export const sendEmail = async ({subject, templateData, templateName, to, attachments} : SendEmailOptions) => {
   
    
    try {
        const templatePath = path.resolve(process.cwd(), `src/app/templates/${templateName}.ejs`);

        const html = await ejs.renderFile(templatePath, templateData);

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