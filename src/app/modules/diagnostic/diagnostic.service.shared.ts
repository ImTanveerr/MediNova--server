 
import { Prisma } from "../../../generated/prisma/client";
import { prisma } from "../../lib/prisma";

export type Db = Prisma.TransactionClient | typeof prisma;

export const toStripeAmount = (amount: number) => Math.round(amount * 100);
export const PATIENT_PAGE = "/dashboard/diagnostics";
