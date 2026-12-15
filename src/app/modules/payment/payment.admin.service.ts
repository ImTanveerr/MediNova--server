import { getAllPayments, getPaymentSummary, getPaymentById } from "./payment.admin.query.service";
import { syncWithStripe, recordCashPayment, refundPayment, resendInvoice } from "./payment.admin.actions.service";

export const PaymentAdminService = {
    getAllPayments,
    getPaymentSummary,
    getPaymentById,
    syncWithStripe,
    recordCashPayment,
    refundPayment,
    resendInvoice,
};
