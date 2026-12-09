const db = require("../config/db");
const { paginatedSelect } = require("../utils/pagination");
const { roundMoney } = require("../utils/validation");
const { HttpError } = require("../utils/httpError");

const assertNoDuplicateBilling = async (
    connection,
    companyId,
    items,
    excludeInvoiceId = null,
    allowRebilling = false
) => {
    const seen = new Set();
    const biltyIds = [];
    const tripIdsWithoutBilty = [];

    for (const item of items || []) {
        const biltyId = item.bilty_id ? Number(item.bilty_id) : null;
        const tripId = item.trip_id ? Number(item.trip_id) : null;
        const key = biltyId ? `bilty:${biltyId}` : tripId ? `trip:${tripId}` : null;

        if (key && seen.has(key)) {
            throw new HttpError(409, "The same transport line cannot appear twice on one invoice");
        }
        if (key) seen.add(key);
        if (biltyId) biltyIds.push(biltyId);
        else if (tripId) tripIdsWithoutBilty.push(tripId);
    }

    const uniqueBiltyIds = [...new Set(biltyIds)].sort((a, b) => a - b);
    const uniqueTripIds = [...new Set(tripIdsWithoutBilty)].sort((a, b) => a - b);

    if (uniqueBiltyIds.length) {
        const placeholders = uniqueBiltyIds.map(() => "?").join(", ");
        await connection.execute(
            `SELECT id
             FROM bilties
             WHERE company_id = ? AND id IN (${placeholders})
             ORDER BY id ASC
             FOR UPDATE`,
            [companyId, ...uniqueBiltyIds]
        );
    }
    if (uniqueTripIds.length) {
        const placeholders = uniqueTripIds.map(() => "?").join(", ");
        await connection.execute(
            `SELECT id
             FROM trips
             WHERE company_id = ? AND id IN (${placeholders})
             ORDER BY id ASC
             FOR UPDATE`,
            [companyId, ...uniqueTripIds]
        );
    }

    const predicates = [];
    const params = [companyId];
    if (uniqueBiltyIds.length) {
        predicates.push(`ii.bilty_id IN (${uniqueBiltyIds.map(() => "?").join(", ")})`);
        params.push(...uniqueBiltyIds);
    }
    if (uniqueTripIds.length) {
        predicates.push(
            `(ii.bilty_id IS NULL AND ii.trip_id IN (${uniqueTripIds.map(() => "?").join(", ")}))`
        );
        params.push(...uniqueTripIds);
    }
    if (!predicates.length) return;

    let sql = `SELECT i.id, i.invoice_number
               FROM invoice_items ii
               INNER JOIN invoices i
                 ON i.id = ii.invoice_id AND i.company_id = ii.company_id
               WHERE i.company_id = ?
                 AND i.status <> 'CANCELLED'
                 AND (${predicates.join(" OR ")})`;
    if (excludeInvoiceId) {
        sql += " AND i.id <> ?";
        params.push(excludeInvoiceId);
    }
    sql += " LIMIT 1";

    const [existing] = await connection.execute(sql, params);
    if (existing[0]) {
        throw new HttpError(
            409,
            `Transport line is already billed on invoice ${existing[0].invoice_number}`
        );
    }

    if (!allowRebilling) {
        const [cancelled] = await connection.execute(
            sql.replace("i.status <> 'CANCELLED'", "i.status = 'CANCELLED'"),
            params
        );
        if (cancelled[0]) {
            throw new HttpError(
                403,
                "This transport line was previously billed; an authorized rebill is required"
            );
        }
    }
};

const createInvoice = async (data) => {
    const connection = await db.getConnection();

    try {
        await connection.beginTransaction();
        await connection.execute(
            `SELECT id
             FROM companies
             WHERE id = ?
             LIMIT 1
             FOR UPDATE`,
            [data.company_id]
        );
        const [numberRows] = await connection.execute(
            `SELECT id
             FROM invoices
             WHERE company_id = ? AND invoice_number = ?
             LIMIT 1
             FOR UPDATE`,
            [data.company_id, data.invoice_number]
        );
        if (numberRows[0]) {
            throw new HttpError(409, "Invoice number already exists");
        }
        await assertNoDuplicateBilling(
            connection,
            data.company_id,
            data.items,
            null,
            data.allow_rebilling === true
        );

        const [invoiceResult] = await connection.execute(
            `INSERT INTO invoices
            (
                company_id,
                client_id,
                invoice_number,
                invoice_date,
                due_date,
                taxable_amount,
                subtotal,
                tax_amount,
                total_amount,
                deduction_amount,
                balance_amount,
                status,
                supplier_legal_name,
                supplier_address,
                supplier_gstin,
                supplier_state_code,
                client_name,
                client_billing_address,
                client_gstin,
                client_state_code,
                service_description,
                hsn_sac,
                payment_terms,
                total_quantity
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                data.company_id,
                data.client_id,
                data.invoice_number,
                data.invoice_date,
                data.due_date || null,
                data.taxable_amount,
                data.subtotal,
                data.tax_amount,
                data.total_amount,
                data.deduction_amount,
                data.balance_amount,
                data.supplier_legal_name || null,
                data.supplier_address || null,
                data.supplier_gstin || null,
                data.supplier_state_code || null,
                data.client_name || null,
                data.client_billing_address || null,
                data.client_gstin || null,
                data.client_state_code || null,
                data.service_description || "Transportation of Goods by Road",
                data.hsn_sac || "996791",
                data.payment_terms || null,
                data.total_quantity || 0
            ]
        );

        const invoiceId = invoiceResult.insertId;

        if (Array.isArray(data.items)) {
            for (const item of data.items) {
                await insertItem(connection, data.company_id, invoiceId, item);
            }
        }

        await replaceTaxes(connection, data.company_id, invoiceId, data.taxes);

        await connection.commit();

        return invoiceId;
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

const getInvoices = async (companyId, pagination, filters = {}) => {
    const { where, params } = require("../utils/queryFilters").buildListWhere({
        companyId,
        filters,
        searchColumns: ["invoice_number"],
        dateColumn: "invoice_date"
    });

    if (filters.overdue) {
        const overdueSql =
            "due_date IS NOT NULL AND due_date < CURDATE() AND status IN ('SENT','PARTIAL')";
        return paginatedSelect(db, {
            table: "invoices",
            columns: "*",
            where: where ? `${where} AND ${overdueSql}` : overdueSql,
            params,
            pagination
        });
    }

    return paginatedSelect(db, {
        table: "invoices",
        columns: "*",
        where,
        params,
        pagination
    });
};

const getInvoiceById = async (id, companyId) => {
    const [invoiceRows] = await db.execute(
        `SELECT *
         FROM invoices
         WHERE id = ? AND company_id = ?
         LIMIT 1`,
        [id, companyId]
    );

    if (!invoiceRows[0]) {
        return null;
    }

    const [items] = await db.execute(
        `SELECT *
         FROM invoice_items
         WHERE invoice_id = ? AND company_id = ?
         ORDER BY id ASC`,
        [id, companyId]
    );

    const [taxes] = await db.execute(
        `SELECT *
         FROM invoice_taxes
         WHERE invoice_id = ? AND company_id = ?
         ORDER BY id ASC`,
        [id, companyId]
    );
    const [paymentRows] = await db.execute(
        `SELECT COALESCE(SUM(gross_amount), 0) AS payment_received,
                COALESCE(SUM(net_received_amount), 0) AS cash_received,
                COALESCE(SUM(deduction_amount), 0) AS deductions
         FROM invoice_payments
         WHERE invoice_id = ? AND company_id = ? AND status = 'CONFIRMED'`,
        [id, companyId]
    );

    return {
        ...invoiceRows[0],
        items,
        taxes,
        payment_received: paymentRows[0]?.payment_received || 0,
        cash_received: paymentRows[0]?.cash_received || 0,
        payment_deductions: paymentRows[0]?.deductions || 0
    };
};

const insertItem = async (connection, companyId, invoiceId, item) => {
    await connection.execute(
        `INSERT INTO invoice_items
        (
            company_id,
            invoice_id,
            trip_id,
            bilty_id,
            description,
            hsn_sac,
            consignor_invoice_number,
            consignor_invoice_date,
            consignor_name,
            from_location,
            destination,
            vehicle_type,
            vehicle_number,
            gr_lr_number,
            reporting_date,
            delivery_date,
            quantity,
            freight,
            detention,
            hamali,
            other_charges,
            touchpoint_charges,
            item_total
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
            companyId,
            invoiceId,
            item.trip_id || null,
            item.bilty_id || null,
            item.description || null,
            item.hsn_sac || "996791",
            item.consignor_invoice_number || null,
            item.consignor_invoice_date || null,
            item.consignor_name || null,
            item.from_location || null,
            item.destination || null,
            item.vehicle_type || null,
            item.vehicle_number || null,
            item.gr_lr_number || null,
            item.reporting_date || null,
            item.delivery_date || null,
            item.quantity == null ? null : item.quantity,
            item.freight || 0,
            item.detention || 0,
            item.hamali || 0,
            item.other_charges || 0,
            item.touchpoint_charges || 0,
            item.item_total || 0
        ]
    );
};

const replaceTaxes = async (connection, companyId, invoiceId, taxes) => {
    await connection.execute(
        `DELETE FROM invoice_taxes
         WHERE invoice_id = ? AND company_id = ?`,
        [invoiceId, companyId]
    );

    if (!Array.isArray(taxes)) {
        return;
    }

    for (const tax of taxes) {
        await connection.execute(
            `INSERT INTO invoice_taxes
            (company_id, invoice_id, tax_type, tax_rate, taxable_amount, tax_amount)
            VALUES (?, ?, ?, ?, ?, ?)`,
            [
                companyId,
                invoiceId,
                tax.tax_type,
                tax.tax_rate,
                tax.taxable_amount,
                tax.tax_amount
            ]
        );
    }
};

const findByNumber = async (companyId, invoiceNumber) => {
    const [rows] = await db.execute(
        `SELECT id
         FROM invoices
         WHERE company_id = ? AND invoice_number = ?
         LIMIT 1`,
        [companyId, invoiceNumber]
    );

    return rows[0] || null;
};

const updateInvoice = async (id, companyId, data) => {
    const connection = await db.getConnection();

    try {
        await connection.beginTransaction();
        await assertNoDuplicateBilling(
            connection,
            companyId,
            data.items,
            id,
            false
        );
        const [invoiceRows] = await connection.execute(
            `SELECT id
             FROM invoices
             WHERE id = ? AND company_id = ? AND status = 'DRAFT'
             LIMIT 1
             FOR UPDATE`,
            [id, companyId]
        );
        if (!invoiceRows.length) {
            await connection.rollback();
            return 0;
        }

        await connection.execute(
            `UPDATE invoices
             SET client_id = ?,
                 invoice_date = ?,
                 due_date = ?,
                 taxable_amount = ?,
                 subtotal = ?,
                 tax_amount = ?,
                 total_amount = ?,
                 deduction_amount = ?,
                 balance_amount = ?,
                 supplier_legal_name = ?,
                 supplier_address = ?,
                 supplier_gstin = ?,
                 supplier_state_code = ?,
                 client_name = ?,
                 client_billing_address = ?,
                 client_gstin = ?,
                 client_state_code = ?,
                 service_description = ?,
                 hsn_sac = ?,
                 payment_terms = ?,
                 total_quantity = ?
             WHERE id = ? AND company_id = ? AND status = 'DRAFT'`,
            [
                data.client_id,
                data.invoice_date,
                data.due_date || null,
                data.taxable_amount,
                data.subtotal,
                data.tax_amount,
                data.total_amount,
                data.deduction_amount,
                data.balance_amount,
                data.supplier_legal_name || null,
                data.supplier_address || null,
                data.supplier_gstin || null,
                data.supplier_state_code || null,
                data.client_name || null,
                data.client_billing_address || null,
                data.client_gstin || null,
                data.client_state_code || null,
                data.service_description || "Transportation of Goods by Road",
                data.hsn_sac || "996791",
                data.payment_terms || null,
                data.total_quantity || 0,
                id,
                companyId
            ]
        );

        await connection.execute(
            `DELETE FROM invoice_items
             WHERE invoice_id = ? AND company_id = ?`,
            [id, companyId]
        );

        if (Array.isArray(data.items)) {
            for (const item of data.items) {
                await insertItem(connection, companyId, id, item);
            }
        }

        await replaceTaxes(connection, companyId, id, data.taxes);

        await connection.commit();
        return 1;
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

const updateStatus = async (id, companyId, status, userId = null) => {
    const assignments = ["status = ?"];
    const params = [status];
    if (status === "APPROVED") {
        assignments.push("approved_by = ?", "approved_at = CURRENT_TIMESTAMP");
        params.push(userId);
    }
    if (status === "SENT") {
        assignments.push("sent_at = CURRENT_TIMESTAMP");
    }
    params.push(id, companyId);
    const [result] = await db.execute(
        `UPDATE invoices
         SET ${assignments.join(", ")}
         WHERE id = ? AND company_id = ?`,
        params
    );

    return result.affectedRows;
};

const recalculateInvoiceBalance = async (connection, invoice) => {
    const [rows] = await connection.execute(
        `SELECT COALESCE(SUM(gross_amount), 0) AS confirmed_amount
         FROM invoice_payments
         WHERE company_id = ? AND invoice_id = ? AND status = 'CONFIRMED'`,
        [invoice.company_id, invoice.id]
    );
    const confirmedAmount = roundMoney(rows[0]?.confirmed_amount || 0);
    const totalAmount = roundMoney(invoice.total_amount);
    const balanceAmount = Math.max(0, roundMoney(totalAmount - confirmedAmount));

    let status = invoice.status;
    if (!["DRAFT", "APPROVED", "CANCELLED"].includes(invoice.status)) {
        status = balanceAmount === 0
            ? "PAID"
            : confirmedAmount > 0
                ? "PARTIAL"
                : "SENT";
    }

    await connection.execute(
        `UPDATE invoices
         SET balance_amount = ?, status = ?
         WHERE id = ? AND company_id = ?`,
        [balanceAmount, status, invoice.id, invoice.company_id]
    );

    return { balance_amount: balanceAmount, status };
};

module.exports = {
    createInvoice,
    getInvoices,
    getInvoiceById,
    findByNumber,
    updateInvoice,
    updateStatus,
    recalculateInvoiceBalance
};
