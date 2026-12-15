import { prisma } from "./prisma";

export const LANGUAGES = ["en", "bn"] as const;
export type Language = (typeof LANGUAGES)[number];

export const isLanguage = (value: unknown): value is Language => LANGUAGES.includes(value as Language);

/** Each user's chosen language (missing or unknown users are English). */
export const languagesOf = async (userIds: string[]): Promise<Map<string, Language>> => {
    const ids = [...new Set(userIds.filter(Boolean))];
    if (ids.length === 0) return new Map();
    const rows = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, language: true } });
    return new Map(rows.map((row) => [row.id, isLanguage(row.language) ? row.language : "en"]));
};

/** The language of the account with this email (English if there is none). */
export const languageOfEmail = async (email: string): Promise<Language> => {
    const row = await prisma.user.findUnique({ where: { email }, select: { language: true } });
    return isLanguage(row?.language) ? row.language : "en";
};
