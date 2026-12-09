const db = require("../config/db");
const { paginatedSelect } = require("../utils/pagination");
const { roundMoney } = require("../utils/validation");
const { HttpError } = require("../utils/httpError");
const { assertTransition } = require("../utils/statusTransitions");
const invoiceModel = require("./invoiceModel");

const createPayment = async (data) => {
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();
        const [invoiceRows] = await connection.execute(
            `SELECT *
             FROM invoices
             WHERE id = ? AND company_id = ?
             LIMIT 1
             FOR UPDATE`,
            [data.invoice_id, data.company_id]
        );
        const invoice = invoiceRows[0];
        if (!invoice) {
            throw new HttpError(404, "Invoice not found");
        }
        if (!["SENT", "PARTIAL"].includes(invoice.status)) {
            throw new HttpError(400, "Payments can only be recorded for sent or partially paid invoices");
        }

        const [pendingRows] = await connection.execute(
            `SELECT COALESCE(SUM(gross_amount), 0) AS pending_amount
             FROM invoice_payments
             WHERE company_id = ? AND invoice_id = ? AND status = 'PENDING'`,
            [data.company_id, data.invoice_id]
        );
        const availableBalance = roundMoney(
            Number(invoice.balance_amount) - Number(pendingRows[0]?.pending_amount || 0)
        );
        if (data.gross_amount > availableBalance + 0.009) {
            throw new HttpError(
                400,
                `Payment amount exceeds the remaining unreserved balance (${Math.max(0, availableBalance)})`
            );
        }

        const [result] = await connection.execute(
            `INSERT INTO invoice_payments
            (
                company_id, invoice_id, payment_date, gross_amount,
                deduction_amount, net_received_amount, payment_method,
                reference_no, bank_details, transaction_id, notes, status
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING')`,
            [
                data.company_id,
                data.invoice_id,
                data.payment_date,
                data.gross_amount,
                0,
                data.gross_amount,
                data.payment_method,
                data.reference_no || null,
                data.bank_details || null,
                data.transaction_id || null,
                data.notes || null
            ]
        );

        for (const deduction of data.deductions || []) {
            await connection.execute(
                `INSERT INTO invoice_payment_deductions
                (company_id, invoice_payment_id, deduction_type, amount, remarks)
                VALUES (?, ?, ?, ?, ?)`,
                [
                    data.company_id,
                    result.insertId,
                    deduction.deduction_type,
                    deduction.amount,
                    deduction.remarks || null
                ]
            );
        }
        await recalcHeaderTotals(connection, result.insertId, data.company_id);
        await connection.commit();
        return result.insertId;
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

const getPayments = async (companyId, pagination) => {
    return paginatedSelect(db, {
        table: "invoice_payments",
        columns: "*",
        where: "company_id = ?",
        params: [companyId],
        pagination
    });
};

const getPaymentById = async (id, companyId) => {
    const [rows] = await db.execute(
        `SELECT *
         FROM invoice_payments
         WHERE id = ? AND company_id = ?
         LIMIT 1`,
        [id, companyId]
    );

    if (!rows[0]) return null;
    const [deductions] = await db.execute(
        `SELECT id, deduction_type, amount, remarks, created_at
         FROM invoice_payment_deductions
         WHERE invoice_payment_id = ? AND company_id = ?
         ORDER BY id ASC`,
        [id, companyId]
    );
    return { ...rows[0], deductions };
};

const recalcHeaderTotals = async (connection, paymentId, companyId) => {
    const [sumRows] = await connection.execute(
        `SELECT COALESCE(SUM(amount), 0) AS deduction_amount
         FROM invoice_payment_deductions
         WHERE invoice_payment_id = ? AND company_id = ?`,
        [paymentId, companyId]
    );

    const [paymentRows] = await connection.execute(
        `SELECT *
         FROM invoice_payments
         WHERE id = ? AND company_id = ?
         LIMIT 1`,
        [paymentId, companyId]
    );

    const payment = paymentRows[0];

    if (!payment) {
        throw new HttpError(404, "Payment not found");
    }

    const deductionAmount = roundMoney(sumRows[0].deduction_amount);
    const netReceived = roundMoney(Number(payment.gross_amount) - deductionAmount);

    await connection.execute(
        `UPDATE invoice_payments
         SET deduction_amount = ?,
             net_received_amount = ?
         WHERE id = ? AND company_id = ?`,
        [deductionAmount, netReceived < 0 ? 0 : netReceived, paymentId, companyId]
    );

    return {
        ...payment,
        deduction_amount: deductionAmount,
        net_received_amount: netReceived < 0 ? 0 : netReceived
    };
};

const updateStatus = async (id, companyId, status, userId = null) => {
    const connection = await db.getConnection();

    try {
        await connection.beginTransaction();

        const [paymentRows] = await connection.execute(
            `SELECT *
             FROM invoice_payments
             WHERE id = ? AND company_id = ?
             LIMIT 1 FOR UPDATE`,
            [id, companyId]
        );

        const payment = paymentRows[0];

        if (!payment) {
            throw new HttpError(404, "Payment not found");
        }

        const nextStatus = status === "REVERSED" ? "CANCELLED" : status;

        assertTransition("payment", payment.status, nextStatus);

        const [invoiceRows] = await connection.execute(
            `SELECT *
             FROM invoices
             WHERE id = ? AND company_id = ?
             LIMIT 1 FOR UPDATE`,
            [payment.invoice_id, companyId]
        );

        const invoice = invoiceRows[0];

        if (!invoice) {
            throw new HttpError(400, "Invoice not found for this company");
        }

        if (invoice.status === "CANCELLED" && nextStatus === "CONFIRMED") {
            throw new HttpError(400, "Payments cannot be confirmed on a cancelled invoice");
        }

        await connection.execute(
            `UPDATE invoice_payments
             SET status = ?,
                 confirmed_by = CASE WHEN ? = 'CONFIRMED' THEN ? ELSE confirmed_by END,
                 confirmed_at = CASE WHEN ? = 'CONFIRMED' THEN CURRENT_TIMESTAMP ELSE confirmed_at END
             WHERE id = ? AND company_id = ?`,
            [nextStatus, nextStatus, userId, nextStatus, id, companyId]
        );

        if (payment.status === "PENDING" && nextStatus === "CONFIRMED") {
            await invoiceModel.recalculateInvoiceBalance(connection, invoice);
        }

        if (payment.status === "CONFIRMED" && nextStatus === "CANCELLED") {
            await invoiceModel.recalculateInvoiceBalance(connection, invoice);
        }

        await connection.commit();

        return 1;
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

module.exports = {
    createPayment,
    getPayments,
    getPaymentById,
    recalcHeaderTotals,
    updateStatus
};
