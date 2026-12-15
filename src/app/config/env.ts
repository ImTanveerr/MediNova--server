import crypto from 'node:crypto';
import dotenv from 'dotenv';
import { logger } from "../lib/logger";

dotenv.config();

interface EnvConfig {
    NODE_ENV: string;
    PORT: string;
    DATABASE_URL: string;
    BETTER_AUTH_SECRET: string;
    BETTER_AUTH_URL: string;
    /** PEM private key (ES256 / P-256) that signs access tokens. Never leaves the backend. */
    ACCESS_TOKEN_PRIVATE_KEY: string;
    /** Its public half, derived at startup; the website gets a copy to check tokens. */
    ACCESS_TOKEN_PUBLIC_KEY: string;
    REFRESH_TOKEN_SECRET: string;
    ACCESS_TOKEN_EXPIRES_IN: string;
    REFRESH_TOKEN_EXPIRES_IN: string;
    BETTER_AUTH_SESSION_TOKEN_EXPIRES_IN: string;
    BETTER_AUTH_SESSION_TOKEN_UPDATE_AGE: string;
    EMAIL_SENDER:{
        SMTP_USER: string;
        SMTP_PASS: string;
        SMTP_HOST: string;
        SMTP_PORT: string;
        SMTP_FROM: string;
    }
    GOOGLE_CLIENT_ID: string;
    GOOGLE_CLIENT_SECRET: string;
    GOOGLE_CALLBACK_URL: string;
    FRONTEND_URL: string;
    CLOUDINARY:{
        CLOUDINARY_CLOUD_NAME: string;
        CLOUDINARY_API_KEY: string;
        CLOUDINARY_API_SECRET: string;
    },
    STRIPE:{
        STRIPE_SECRET_KEY: string;
        STRIPE_WEBHOOK_SECRET: string;
    },
    SUPER_ADMIN_EMAIL: string;
    SUPER_ADMIN_PASSWORD: string;
}


/** Keys are stored on one line in .env with literal \n; turn those back into line breaks. */
const pem = (text: string) => text.replace(/\\n/g, "\n");

const loadEnvVariables = (): EnvConfig => {

    const requireEnvVariable = [
        'NODE_ENV',
        'PORT',
        'DATABASE_URL',
        'BETTER_AUTH_SECRET',
        'BETTER_AUTH_URL',
        'ACCESS_TOKEN_PRIVATE_KEY',
        'REFRESH_TOKEN_SECRET',
        'ACCESS_TOKEN_EXPIRES_IN',
        'REFRESH_TOKEN_EXPIRES_IN',
        'BETTER_AUTH_SESSION_TOKEN_EXPIRES_IN',
        'BETTER_AUTH_SESSION_TOKEN_UPDATE_AGE',
        'EMAIL_SENDER_SMTP_USER',
        'EMAIL_SENDER_SMTP_PASS',
        'EMAIL_SENDER_SMTP_HOST',
        'EMAIL_SENDER_SMTP_PORT',
        'EMAIL_SENDER_SMTP_FROM',
        'GOOGLE_CLIENT_ID',
        'GOOGLE_CLIENT_SECRET',
        'GOOGLE_CALLBACK_URL',
        'FRONTEND_URL',
        'CLOUDINARY_CLOUD_NAME',
        'CLOUDINARY_API_KEY',
        'CLOUDINARY_API_SECRET',
        'STRIPE_SECRET_KEY',
        'STRIPE_WEBHOOK_SECRET',
        'SUPER_ADMIN_EMAIL',
        'SUPER_ADMIN_PASSWORD',
    ]

    const problems: string[] = [];
    const warnings: string[] = [];
    const value = (name: string) => process.env[name]?.trim() ?? "";

    requireEnvVariable.forEach((variable) => {
        if (!value(variable)) problems.push(`${variable} is missing.`);
    });

    // Formats. Messages name the setting but never print its value (it may be a secret).
    const isProduction = value("NODE_ENV") === "production";
    const checkUrl = (name: string) => {
        if (!value(name)) return;
        try {
            const url = new URL(value(name));
            if (!["http:", "https:"].includes(url.protocol)) problems.push(`${name} must start with http:// or https://.`);
        } catch {
            problems.push(`${name} is not a valid URL.`);
        }
    };
    const checkPort = (name: string) => {
        const n = Number(value(name));
        if (value(name) && (!Number.isInteger(n) || n < 1 || n > 65535)) problems.push(`${name} must be a port number (1-65535).`);
    };
    const checkDuration = (name: string) => {
        if (value(name) && !/^\d+(\.\d+)?\s*(ms|s|m|h|d|w|y)?$/i.test(value(name))) {
            problems.push(`${name} must be a duration such as 15m, 1d or 7d.`);
        }
    };
    const checkSecret = (name: string) => {
        if (value(name) && value(name).length < 32) {
            const text = `${name} is shorter than 32 characters; use a long random value.`;
            if (isProduction) problems.push(text);
            else warnings.push(text);
        }
    };

    if (value("NODE_ENV") && !["development", "production", "test"].includes(value("NODE_ENV"))) {
        problems.push("NODE_ENV must be development, production or test.");
    }
    checkPort("PORT");
    checkPort("EMAIL_SENDER_SMTP_PORT");
    ["BETTER_AUTH_URL", "FRONTEND_URL", "GOOGLE_CALLBACK_URL"].forEach(checkUrl);
    if (value("DATABASE_URL") && !/^postgres(ql)?:\/\//.test(value("DATABASE_URL"))) {
        problems.push("DATABASE_URL must be a PostgreSQL connection string (postgresql://...).");
    }
    ["ACCESS_TOKEN_EXPIRES_IN", "REFRESH_TOKEN_EXPIRES_IN", "BETTER_AUTH_SESSION_TOKEN_EXPIRES_IN", "BETTER_AUTH_SESSION_TOKEN_UPDATE_AGE"].forEach(checkDuration);
    ["BETTER_AUTH_SECRET", "REFRESH_TOKEN_SECRET"].forEach(checkSecret);

    // Access tokens are signed with an EC P-256 private key (ES256). Stored on one line with \n.
    let accessPublicKey = "";
    if (value("ACCESS_TOKEN_PRIVATE_KEY")) {
        try {
            const key = crypto.createPrivateKey(pem(value("ACCESS_TOKEN_PRIVATE_KEY")));
            if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1") {
                problems.push("ACCESS_TOKEN_PRIVATE_KEY must be an EC P-256 key (run: pnpm keys:access).");
            } else {
                accessPublicKey = crypto.createPublicKey(key).export({ type: "spki", format: "pem" }).toString();
            }
        } catch {
            problems.push("ACCESS_TOKEN_PRIVATE_KEY is not a valid PEM private key (run: pnpm keys:access).");
        }
    }
    if (value("STRIPE_SECRET_KEY") && !/^(sk|rk)_(test|live)_/.test(value("STRIPE_SECRET_KEY"))) {
        problems.push("STRIPE_SECRET_KEY does not look like a Stripe secret key (sk_test_... or sk_live_...).");
    }
    if (value("STRIPE_WEBHOOK_SECRET") && !value("STRIPE_WEBHOOK_SECRET").startsWith("whsec_")) {
        // Locally the webhook is optional (payments also confirm through the success page).
        const text = "STRIPE_WEBHOOK_SECRET does not look like a Stripe webhook secret (whsec_...); webhook events will be rejected.";
        if (isProduction) problems.push(text);
        else warnings.push(text);
    }
    if (value("SUPER_ADMIN_EMAIL") && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value("SUPER_ADMIN_EMAIL"))) {
        problems.push("SUPER_ADMIN_EMAIL is not a valid email address.");
    }

    warnings.forEach((text) => logger.warn(`[env] Warning: ${text}`));
    if (problems.length) {
        // A plain Error (not an HTTP error): the server must not start with a broken configuration.
        throw new Error(`The server can't start: fix these settings in .env\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    }

    return {
        NODE_ENV: process.env.NODE_ENV as string,
        PORT: process.env.PORT as string,
        DATABASE_URL: process.env.DATABASE_URL as string,
        BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET as string,
        BETTER_AUTH_URL: process.env.BETTER_AUTH_URL as string,
        ACCESS_TOKEN_PRIVATE_KEY: pem(value("ACCESS_TOKEN_PRIVATE_KEY")),
        ACCESS_TOKEN_PUBLIC_KEY: accessPublicKey,
        REFRESH_TOKEN_SECRET: process.env.REFRESH_TOKEN_SECRET as string,
        ACCESS_TOKEN_EXPIRES_IN: process.env.ACCESS_TOKEN_EXPIRES_IN as string,
        REFRESH_TOKEN_EXPIRES_IN: process.env.REFRESH_TOKEN_EXPIRES_IN as string,
        BETTER_AUTH_SESSION_TOKEN_EXPIRES_IN: process.env.BETTER_AUTH_SESSION_TOKEN_EXPIRES_IN as string,
        BETTER_AUTH_SESSION_TOKEN_UPDATE_AGE: process.env.BETTER_AUTH_SESSION_TOKEN_UPDATE_AGE as string,
        EMAIL_SENDER: {
            SMTP_USER: process.env.EMAIL_SENDER_SMTP_USER as string,
            SMTP_PASS: process.env.EMAIL_SENDER_SMTP_PASS as string,
            SMTP_HOST: process.env.EMAIL_SENDER_SMTP_HOST as string,
            SMTP_PORT: process.env.EMAIL_SENDER_SMTP_PORT as string,
            SMTP_FROM: process.env.EMAIL_SENDER_SMTP_FROM as string,
        },
        GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID as string,
        GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET as string,
        GOOGLE_CALLBACK_URL: process.env.GOOGLE_CALLBACK_URL as string,
        FRONTEND_URL: process.env.FRONTEND_URL as string,
        CLOUDINARY: {
            CLOUDINARY_CLOUD_NAME: process.env.CLOUDINARY_CLOUD_NAME as string,
            CLOUDINARY_API_KEY: process.env.CLOUDINARY_API_KEY as string,
            CLOUDINARY_API_SECRET: process.env.CLOUDINARY_API_SECRET as string,
        },
        STRIPE: {
            STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY as string,
            STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET as string,
        },
        SUPER_ADMIN_EMAIL: process.env.SUPER_ADMIN_EMAIL as string,
        SUPER_ADMIN_PASSWORD: process.env.SUPER_ADMIN_PASSWORD as string,
    }
}

export const envVars = loadEnvVariables();