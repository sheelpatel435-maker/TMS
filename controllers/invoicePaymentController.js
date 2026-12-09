const invoicePaymentModel = require("../models/invoicePaymentModel");
const { parsePagination } = require("../utils/pagination");
const { sendError, HttpError } = require("../utils/httpError");
const {
    isMissing,
    firstPresent,
    isValidAmount,
    roundMoney,
    toNumber,
    isoDate,
    requirePositiveAmount
} = require("../utils/validation");
const { assertOwned, resolveCompanyId } = require("../utils/companyScope");
const { isAllowedStatus } = require("../utils/statusTransitions");
const { writeAudit } = require("../utils/audit");

const createPayment = async (req, res) => {
    try {
        const {
            invoice_id,
            payment_reference,
            reference_no,
            payment_date,
            amount,
            gross_payment_amount,
            gross_amount,
            deduction_amount,
            net_received_amount,
            payment_method,
            deductions,
            bank_details,
            transaction_id,
            notes
        } = req.body;

        if (isMissing(invoice_id) || isMissing(payment_date) || isMissing(payment_method)) {
            throw new HttpError(
                400,
                "invoice_id, payment_date and payment_method are required"
            );
        }

        const companyId = resolveCompanyId(req);
        const normalizedPaymentDate = isoDate(payment_date, "payment_date", false);
        const invoice = await assertOwned(
            "invoices",
            invoice_id,
            companyId,
            "Invoice"
        );

        if (!["SENT", "PARTIAL"].includes(invoice.status)) {
            throw new HttpError(
                400,
                "Payments can only be recorded for sent or partially paid invoices"
            );
        }

        const gross = firstPresent(gross_amount, gross_payment_amount, amount);

        if (!isValidAmount(gross) || toNumber(gross) <= 0) {
            throw new HttpError(400, "Payment amount must be greater than 0");
        }

        const grossRounded = roundMoney(gross);
        let normalizedDeductions = [];
        if (deductions !== undefined && !Array.isArray(deductions)) {
            throw new HttpError(400, "deductions must be an array");
        }
        if (Array.isArray(deductions)) {
            normalizedDeductions = deductions.map((deduction, index) => {
                if (!["TDS", "OTHER"].includes(deduction.deduction_type)) {
                    throw new HttpError(
                        400,
                        `deductions[${index}].deduction_type must be TDS or OTHER`
                    );
                }
                return {
                    deduction_type: deduction.deduction_type,
                    amount: requirePositiveAmount(
                        deduction.amount,
                        `deductions[${index}].amount`
                    ),
                    remarks: String(deduction.remarks || "").trim() || null
                };
            });
        } else if (isValidAmount(deduction_amount) && Number(deduction_amount) > 0) {
            const deductionType = req.body.deduction_type || "TDS";
            if (!["TDS", "OTHER"].includes(deductionType)) {
                throw new HttpError(400, "deduction_type must be TDS or OTHER");
            }
            normalizedDeductions = [{
                deduction_type: deductionType,
                amount: requirePositiveAmount(deduction_amount, "deduction_amount"),
                remarks: req.body.deduction_remarks || null
            }];
        }

        const deductionTotal = roundMoney(
            normalizedDeductions.reduce((sum, item) => sum + item.amount, 0)
        );
        if (deductionTotal > grossRounded + 0.009) {
            throw new HttpError(400, "Total deductions cannot exceed the payment amount");
        }
        const net = roundMoney(grossRounded - deductionTotal);
        if (
            net_received_amount !== undefined &&
            (!isValidAmount(net_received_amount) ||
                Math.abs(roundMoney(net_received_amount) - net) > 0.009)
        ) {
            throw new HttpError(
                400,
                "net_received_amount must equal payment amount minus deductions"
            );
        }

        const paymentId = await invoicePaymentModel.createPayment({
            company_id: companyId,
            invoice_id,
            payment_date: normalizedPaymentDate,
            gross_amount: grossRounded,
            deduction_amount: deductionTotal,
            net_received_amount: net,
            payment_method,
            reference_no: firstPresent(reference_no, payment_reference),
            bank_details,
            transaction_id,
            notes,
            deductions: normalizedDeductions
        });
        await writeAudit(
            req,
            "INVOICE_PAYMENT_CREATED",
            "invoice_payment",
            paymentId,
            undefined,
            { required: true }
        );

        return res.status(201).json({
            success: true,
            message: "Invoice payment created successfully",
            payment_id: paymentId
        });
    } catch (error) {
        return sendError(res, error);
    }
};

const getPayments = async (req, res) => {
    try {
        const { rows: payments, pagination } =
            await invoicePaymentModel.getPayments(
                resolveCompanyId(req),
                parsePagination(req.query)
            );

        return res.status(200).json({
            success: true,
            payments,
            pagination
        });
    } catch (error) {
        return sendError(res, error);
    }
};

const getPaymentById = async (req, res) => {
    try {
        const payment = await invoicePaymentModel.getPaymentById(
            req.params.id,
            resolveCompanyId(req)
        );

        if (!payment) {
            throw new HttpError(404, "Payment not found");
        }

        return res.status(200).json({
            success: true,
            payment
        });
    } catch (error) {
        return sendError(res, error);
    }
};

const updateStatus = async (req, res) => {
    try {
        let { status } = req.body;

        if (status === "REVERSED") {
            status = "CANCELLED";
        }

        if (!isAllowedStatus("payment", status)) {
            throw new HttpError(400, "Status must be CONFIRMED or CANCELLED");
        }

        await invoicePaymentModel.updateStatus(
            req.params.id,
            resolveCompanyId(req),
            status,
            req.user?.id || null
        );

        await writeAudit(
            req,
            status === "CONFIRMED" ? "PAYMENT_CONFIRMED" : "PAYMENT_STATUS_UPDATED",
            "invoice_payment",
            req.params.id,
            undefined,
            { required: true }
        );

        return res.status(200).json({
            success: true,
            message: "Payment status updated successfully"
        });
    } catch (error) {
        return sendError(res, error);
    }
};

module.exports = {
    createPayment,
    getPayments,
    getPaymentById,
    updateStatus
};
