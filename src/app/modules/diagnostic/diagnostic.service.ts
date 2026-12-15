import { getTests, createTest, updateTest, deleteTest } from "./diagnostic.catalog.service";
import { resolvePrescribedTests, prescribedTestRows, diffTestRows, syncTestPayment, expireCheckout, sameTests } from "./diagnostic.prescribing";
import { getMyTests } from "./diagnostic.orders.service";
import { createCheckout, fulfillCheckout, verifySession } from "./diagnostic.checkout.service";
import { getOrders } from "./diagnostic.admin.service";

export const DiagnosticService = {
    getTests,
    createTest,
    updateTest,
    deleteTest,
    resolvePrescribedTests,
    prescribedTestRows,
    diffTestRows,
    syncTestPayment,
    expireCheckout,
    sameTests,
    getMyTests,
    createCheckout,
    fulfillCheckout,
    verifySession,
    getOrders,
};
