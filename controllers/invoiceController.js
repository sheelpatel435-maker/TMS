const invoiceModel = require("../models/invoiceModel");
const invoiceDeliveryModel = require("../models/invoiceDeliveryModel");
const clientModel = require("../models/clientModel");
const companyModel = require("../models/companyModel");
const { generateInvoicePdf } = require("../utils/invoicePdf");
const { sendInvoiceEmail } = require("../utils/invoiceEmail");
const { parsePagination } = require("../utils/pagination");
const { sendError, HttpError } = require("../utils/httpError");
const {
    isMissing,
    isValidAmount,
    roundMoney,
    toNumber,
    assertDateOrder,
    isoDate
} = require("../utils/validation");
const { assertOwned, resolveCompanyId } = require("../utils/companyScope");
const { assertTransition, isAllowedStatus } = require("../utils/statusTransitions");
const { parseListFilters } = require("../utils/queryFilters");
const { writeAudit } = require("../utils/audit");

const buildTaxes = (taxes, subtotal, taxAmount) => {
    if (Array.isArray(taxes) && taxes.length) {
        return taxes.map((tax) => ({
            tax_type: tax.tax_type || "GST",
            tax_rate: isValidAmount(tax.tax_rate) ? roundMoney(tax.tax_rate) : 0,
            taxable_amount: isValidAmount(tax.taxable_amount)
                ? roundMoney(tax.taxable_amount)
                : subtotal,
            tax_amount: isValidAmount(tax.tax_amount)
                ? roundMoney(tax.tax_amount)
                : 0
        }));
    }

    if (taxAmount <= 0) {
        return [];
    }

    return [{
        tax_type: "GST",
        tax_rate: subtotal > 0 ? roundMoney((taxAmount / subtotal) * 100) : 0,
        taxable_amount: subtotal,
        tax_amount: taxAmount
    }];
};

const normalizeLineAmount = (value, fieldName) => {
    if (value === undefined || value === null || value === "") return 0;
    if (!isValidAmount(value)) {
        throw new HttpError(400, `${fieldName} must be a non-negative amount`);
    }
    return roundMoney(value);
};

const calculateTaxes = (body, subtotal, client, company) => {
    if (Array.isArray(body.taxes) && body.taxes.length) {
        const taxes = body.taxes.map((tax, index) => {
            const taxType = String(tax.tax_type || "GST").trim().toUpperCase();
            if (!["CGST", "SGST", "IGST", "GST"].includes(taxType)) {
                throw new HttpError(
                    400,
                    `taxes[${index}].tax_type must be CGST, SGST, IGST or GST`
                );
            }
            const rate = tax.tax_rate === undefined ? 0 : Number(tax.tax_rate);
            if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
                throw new HttpError(400, `taxes[${index}].tax_rate must be between 0 and 100`);
            }
            const taxable = tax.taxable_amount === undefined
                ? subtotal
                : normalizeLineAmount(tax.taxable_amount, `taxes[${index}].taxable_amount`);
            const amount = tax.tax_amount === undefined
                ? roundMoney((taxable * rate) / 100)
                : normalizeLineAmount(tax.tax_amount, `taxes[${index}].tax_amount`);
            return {
                tax_type: taxType,
                tax_rate: roundMoney(rate),
                taxable_amount: taxable,
                tax_amount: amount
            };
        });
        return {
            taxes,
            tax_amount: roundMoney(
                taxes.reduce((sum, tax) => sum + Number(tax.tax_amount), 0)
            )
        };
    }

    if (body.tax_amount !== undefined && body.tax_amount !== null && body.tax_amount !== "") {
        const taxAmount = normalizeLineAmount(body.tax_amount, "tax_amount");
        return {
            taxes: buildTaxes([], subtotal, taxAmount),
            tax_amount: taxAmount
        };
    }

    const preference = String(
        body.tax_preference || client.tax_preference || "AUTO"
    ).toUpperCase();
    const allowedPreferences = new Set([
        "AUTO",
        "INTRA_STATE",
        "INTER_STATE",
        "EXEMPT"
    ]);
    if (!allowedPreferences.has(preference)) {
        throw new HttpError(400, "Invalid tax_preference");
    }
    const rate = body.tax_rate === undefined
        ? Number(client.tax_rate) || 0
        : Number(body.tax_rate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
        throw new HttpError(400, "tax_rate must be between 0 and 100");
    }
    if (preference === "EXEMPT" || rate === 0) {
        return { taxes: [], tax_amount: 0 };
    }

    const interstate = preference === "INTER_STATE" ||
        (preference === "AUTO" &&
            String(company.state_code || "") !== String(client.state_code || ""));
    if (
        preference === "AUTO" &&
        (!company.state_code || !client.state_code)
    ) {
        throw new HttpError(
            400,
            "Set company and client state codes before calculating GST automatically"
        );
    }
    if (interstate) {
        const taxAmount = roundMoney((subtotal * rate) / 100);
        return {
            taxes: [{
                tax_type: "IGST",
                tax_rate: roundMoney(rate),
                taxable_amount: subtotal,
                tax_amount: taxAmount
            }],
            tax_amount: taxAmount
        };
    }

    const halfRate = roundMoney(rate / 2);
    const halfTax = roundMoney((subtotal * rate) / 200);
    const taxes = [
        {
            tax_type: "CGST",
            tax_rate: halfRate,
            taxable_amount: subtotal,
            tax_amount: halfTax
        },
        {
            tax_type: "SGST",
            tax_rate: halfRate,
            taxable_amount: subtotal,
            tax_amount: halfTax
        }
    ];
    return {
        taxes,
        tax_amount: roundMoney(taxes.reduce((sum, tax) => sum + tax.tax_amount, 0))
    };
};

const addPaymentTerms = (invoiceDate, termsDays) => {
    const days = Number(termsDays) || 0;
    if (!days) return null;
    const date = new Date(`${invoiceDate}T00:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
};

const resolvePaymentTermsDays = (client) => {
    const configuredDays = Number(client.payment_terms_days) || 0;
    if (configuredDays > 0) return configuredDays;
    const match = String(client.payment_terms || "").match(/(?:net\s*)?(\d+)\s*days?/i);
    return match ? Number(match[1]) : 0;
};

const firstFilled = (...values) => {
    for (const value of values) {
        if (value !== undefined && value !== null && value !== "") {
            return value;
        }
    }
    return null;
};

const loadVehicleContext = async (companyId, vehicleId) => {
    if (!vehicleId) return { vehicle_number: null, vehicle_type: null };
    const db = require("../config/db");
    const [rows] = await db.execute(
        `SELECT v.registration_no, vt.name AS vehicle_type
         FROM vehicles v
         LEFT JOIN vehicle_types vt
           ON vt.company_id = v.company_id AND vt.id = v.vehicle_type_id
         WHERE v.id = ? AND v.company_id = ?
         LIMIT 1`,
        [vehicleId, companyId]
    );
    return {
        vehicle_number: rows[0]?.registration_no || null,
        vehicle_type: rows[0]?.vehicle_type || null
    };
};

const buildLineItem = async (item, companyId, clientId, defaultHsnSac) => {
    if (isMissing(item.trip_id) && isMissing(item.bilty_id)) {
        throw new HttpError(400, "Each transport line must reference a trip or bilty");
    }

    const trip = await assertOwned("trips", item.trip_id, companyId, "Trip");
    const bilty = await assertOwned("bilties", item.bilty_id, companyId, "Bilty");
    if (
        trip?.client_id &&
        Number(trip.client_id) !== Number(clientId)
    ) {
        throw new HttpError(400, "Trip belongs to a different client");
    }
    if (
        bilty?.client_id &&
        Number(bilty.client_id) !== Number(clientId)
    ) {
        throw new HttpError(400, "Bilty belongs to a different client");
    }
    if (
        trip &&
        !invoiceModel.ELIGIBLE_TRIP_STATUSES.includes(trip.status)
    ) {
        throw new HttpError(
            400,
            `Trip must be ${invoiceModel.ELIGIBLE_TRIP_STATUSES.join("/")} before invoicing (got ${trip.status})`
        );
    }

    const vehicleCtx = await loadVehicleContext(companyId, trip?.vehicle_id);

    const freight = normalizeLineAmount(
        item.freight ?? item.freight_amount,
        "freight"
    );
    const detention = normalizeLineAmount(
        item.detention ?? item.detention_charges,
        "detention"
    );
    const hamali = normalizeLineAmount(
        item.hamali ?? item.hamali_charges,
        "hamali"
    );
    const otherCharges = normalizeLineAmount(item.other_charges, "other_charges");
    const touchpointCharges = normalizeLineAmount(
        item.touchpoint_charges,
        "touchpoint_charges"
    );

    const reportingDate = firstFilled(
        item.reporting_date,
        trip?.start_date ? String(trip.start_date).slice(0, 10) : null
    );
    const deliveryDate = firstFilled(
        item.delivery_date,
        trip?.end_date ? String(trip.end_date).slice(0, 10) : null
    );
    const dates = assertDateOrder(
        reportingDate,
        deliveryDate,
        "reporting_date",
        "delivery_date"
    );

    let quantity =
        item.quantity === undefined || item.quantity === null || item.quantity === ""
            ? null
            : Number(item.quantity);
    if (quantity === null && bilty) {
        const fromBilty = firstFilled(
            bilty.charged_weight_kg,
            bilty.weight_kg,
            bilty.packages
        );
        quantity = fromBilty == null ? null : Number(fromBilty);
    }
    if (quantity !== null && (!Number.isFinite(quantity) || quantity < 0)) {
        throw new HttpError(400, "quantity must be a non-negative number");
    }

    return {
        trip_id: item.trip_id || null,
        bilty_id: item.bilty_id || null,
        description: item.description || null,
        hsn_sac: item.hsn_sac || defaultHsnSac || "996791",
        consignor_invoice_number: item.consignor_invoice_number || null,
        consignor_invoice_date: isoDate(
            item.consignor_invoice_date,
            "consignor_invoice_date"
        ),
        consignor_name: firstFilled(item.consignor_name, bilty?.consignor),
        from_location: firstFilled(
            item.from_location,
            item.from,
            bilty?.pickup_location,
            trip?.source
        ),
        destination: firstFilled(
            item.destination,
            item.to,
            bilty?.drop_location,
            trip?.destination
        ),
        vehicle_type: firstFilled(item.vehicle_type, vehicleCtx.vehicle_type),
        vehicle_number: firstFilled(
            item.vehicle_number,
            item.vehicle_no,
            vehicleCtx.vehicle_number
        ),
        gr_lr_number: firstFilled(
            item.gr_lr_number,
            item.bilty_number,
            bilty?.bilty_number
        ),
        reporting_date: dates.start,
        delivery_date: dates.end,
        quantity,
        freight: roundMoney(freight),
        detention: roundMoney(detention),
        hamali: roundMoney(hamali),
        other_charges: roundMoney(otherCharges),
        touchpoint_charges: roundMoney(touchpointCharges),
        item_total: roundMoney(
            freight + detention + hamali + otherCharges + touchpointCharges
        )
    };
};

const buildInvoiceData = async (body, companyId, existing = null) => {
    const clientId = body.client_id ?? existing?.client_id;
    const invoiceDate = body.invoice_date ?? existing?.invoice_date;
    if (isMissing(clientId) || isMissing(invoiceDate)) {
        throw new HttpError(400, "client_id and invoice_date are required");
    }

    const client = await clientModel.getClientById(clientId, companyId);
    if (!client) {
        throw new HttpError(400, "Client not found for this company");
    }
    const company = await companyModel.getById(companyId);
    if (!company) {
        throw new HttpError(400, "Company not found");
    }

    const normalizedInvoiceDate = isoDate(invoiceDate, "invoice_date", false);
    const defaultDueDate = addPaymentTerms(
        normalizedInvoiceDate,
        resolvePaymentTermsDays(client)
    );
    const requestedDueDate =
        body.due_date !== undefined
            ? body.due_date
            : existing?.due_date || defaultDueDate;
    const dates = assertDateOrder(
        normalizedInvoiceDate,
        requestedDueDate,
        "invoice_date",
        "due_date",
        { startRequired: true }
    );

    const items = Array.isArray(body.items) ? body.items : [];
    const lineItems = [];
    for (const item of items) {
        lineItems.push(
            await buildLineItem(
                item,
                companyId,
                client.id,
                body.hsn_sac || client.hsn_sac
            )
        );
    }
    if (!lineItems.length) {
        throw new HttpError(400, "At least one invoice line item is required");
    }

    const subtotal = roundMoney(
        lineItems.reduce((sum, item) => sum + Number(item.item_total), 0)
    );
    const { taxes, tax_amount } = calculateTaxes(
        body,
        subtotal,
        client,
        company
    );
    const totalAmount = roundMoney(subtotal + tax_amount);
    const totalQuantity = roundMoney(
        lineItems.reduce((sum, item) => sum + Number(item.quantity || 0), 0)
    );
    const paymentTerms =
        body.payment_terms !== undefined
            ? String(body.payment_terms || "").trim() || null
            : client.payment_terms || null;

    return {
        client_id: client.id,
        invoice_date: dates.start,
        due_date: dates.end,
        taxable_amount: subtotal,
        subtotal,
        tax_amount,
        total_amount: totalAmount,
        deduction_amount: 0,
        balance_amount: totalAmount,
        total_quantity: totalQuantity,
        supplier_legal_name: company.legal_name || company.name,
        supplier_address: company.billing_address,
        supplier_gstin: company.gstin,
        supplier_state_code: company.state_code,
        client_name: client.name,
        client_billing_address: client.billing_address || client.address,
        client_gstin: client.gst_number,
        client_state_code: client.state_code,
        service_description:
            body.service_description ||
            "Transportation of Goods by Road",
        hsn_sac: body.hsn_sac || client.hsn_sac || "996791",
        payment_terms: paymentTerms,
        items: lineItems,
        taxes
    };
};

const createInvoice = async (req, res) => {
    try {
        const companyId = resolveCompanyId(req);
        const invoiceNumber = String(req.body.invoice_number || "").trim();

        if (isMissing(req.body.client_id) || !invoiceNumber || isMissing(req.body.invoice_date)) {
            throw new HttpError(400, "client_id, invoice_number and invoice_date are required");
        }

        const existing = await invoiceModel.findByNumber(
            companyId,
            invoiceNumber
        );

        if (existing) {
            throw new HttpError(409, "Invoice number already exists");
        }

        const invoiceData = await buildInvoiceData(req.body, companyId);

        const invoiceId = await invoiceModel.createInvoice({
            ...invoiceData,
            company_id: companyId,
            invoice_number: invoiceNumber,
            allow_rebilling: req.allowRebilling === true
        });

        await writeAudit(
            req,
            req.allowRebilling === true ? "INVOICE_REBILLED" : "INVOICE_CREATED",
            "invoice",
            invoiceId
        );

        return res.status(201).json({
            success: true,
            message: "Invoice created successfully",
            invoice_id: invoiceId
        });
    } catch (error) {
        return sendError(res, error);
    }
};

const rebillInvoice = async (req, res) => {
    req.allowRebilling = true;
    return createInvoice(req, res);
};

const getInvoices = async (req, res) => {
    try {
        const companyId = resolveCompanyId(req);
        const { rows: invoices, pagination } = await invoiceModel.getInvoices(
            companyId,
            parsePagination(req.query),
            parseListFilters(req.query)
        );

        return res.status(200).json({
            success: true,
            invoices,
            pagination
        });
    } catch (error) {
        return sendError(res, error);
    }
};

const getInvoiceById = async (req, res) => {
    try {
        const invoice = await invoiceModel.getInvoiceById(
            req.params.id,
            resolveCompanyId(req)
        );

        if (!invoice) {
            throw new HttpError(404, "Invoice not found");
        }

        return res.status(200).json({
            success: true,
            invoice
        });
    } catch (error) {
        return sendError(res, error);
    }
};

const updateInvoice = async (req, res) => {
    try {
        const companyId = resolveCompanyId(req);
        const invoice = await invoiceModel.getInvoiceById(req.params.id, companyId);

        if (!invoice) {
            throw new HttpError(404, "Invoice not found");
        }

        if (invoice.status !== "DRAFT") {
            throw new HttpError(400, "Only DRAFT invoices can be edited");
        }

        const invoiceData = await buildInvoiceData(
            req.body,
            companyId,
            invoice
        );

        const updated = await invoiceModel.updateInvoice(req.params.id, companyId, {
            ...invoiceData
        });

        if (!updated) {
            throw new HttpError(400, "Invoice could not be updated");
        }

        await writeAudit(req, "INVOICE_UPDATED", "invoice", req.params.id);

        return res.status(200).json({
            success: true,
            message: "Invoice updated successfully"
        });
    } catch (error) {
        return sendError(res, error);
    }
};

const deactivateInvoice = async (req, res) => {
    try {
        const companyId = resolveCompanyId(req);
        const invoice = await invoiceModel.getInvoiceById(req.params.id, companyId);

        if (!invoice) {
            throw new HttpError(404, "Invoice not found");
        }

        if (invoice.status === "CANCELLED") {
            return res.status(200).json({
                success: true,
                message: "Invoice already cancelled"
            });
        }

        assertTransition("invoice", invoice.status, "CANCELLED");
        await invoiceModel.updateStatus(
            req.params.id,
            companyId,
            "CANCELLED",
            req.user?.id || null
        );
        await writeAudit(
            req,
            "INVOICE_CANCELLED",
            "invoice",
            req.params.id,
            `${invoice.status} -> CANCELLED`
        );

        return res.status(200).json({
            success: true,
            message: "Invoice cancelled successfully"
        });
    } catch (error) {
        return sendError(res, error);
    }
};

const updateStatus = async (req, res) => {
    try {
        const { status } = req.body;

        if (!isAllowedStatus("invoice", status)) {
            throw new HttpError(400, "Invalid invoice status");
        }
        if (!["APPROVED", "CANCELLED"].includes(status)) {
            throw new HttpError(
                400,
                "Only approval and cancellation are manual invoice status changes; email and payments update other statuses"
            );
        }

        const companyId = resolveCompanyId(req);
        const invoice = await invoiceModel.getInvoiceById(
            req.params.id,
            companyId
        );

        if (!invoice) {
            throw new HttpError(404, "Invoice not found");
        }

        assertTransition("invoice", invoice.status, status);

        await invoiceModel.updateStatus(
            req.params.id,
            companyId,
            status,
            req.user?.id || null
        );

        await writeAudit(
            req,
            status === "CANCELLED" ? "INVOICE_CANCELLED" : "INVOICE_STATUS_UPDATED",
            "invoice",
            req.params.id,
            `${invoice.status} -> ${status}`
        );

        return res.status(200).json({
            success: true,
            message: "Invoice status updated successfully"
        });
    } catch (error) {
        return sendError(res, error);
    }
};

const escapeHtml = (value) =>
    String(value ?? "-")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");

const PDF_ALLOWED_STATUSES = new Set([
    "APPROVED",
    "SENT",
    "PARTIAL",
    "PAID"
]);

const printInvoice = async (req, res) => {
    try {
        const invoice = await invoiceModel.getInvoiceById(
            req.params.id,
            resolveCompanyId(req)
        );

        if (!invoice) {
            throw new HttpError(404, "Invoice not found");
        }
        if (!PDF_ALLOWED_STATUSES.has(invoice.status)) {
            throw new HttpError(
                400,
                "Approve the invoice before printing (DRAFT/CANCELLED not allowed)"
            );
        }

        const itemRows = (invoice.items || [])
            .map(
                (item) =>
                    `<tr>
                        <td>${escapeHtml(item.description || "-")}</td>
                        <td>${escapeHtml(item.gr_lr_number || "-")}</td>
                        <td>${escapeHtml(`${item.from_location || "-"} - ${item.destination || "-"}`)}</td>
                        <td>${escapeHtml(`${item.vehicle_type || "-"} / ${item.vehicle_number || "-"}`)}</td>
                        <td>${escapeHtml(item.quantity ?? "-")}</td>
                        <td>${escapeHtml(item.freight)}</td>
                        <td>${escapeHtml(item.detention)}</td>
                        <td>${escapeHtml(item.hamali)}</td>
                        <td>${escapeHtml(item.other_charges)}</td>
                        <td>${escapeHtml(item.touchpoint_charges)}</td>
                        <td>${escapeHtml(item.item_total)}</td>
                    </tr>`
            )
            .join("");
        const taxRows = (invoice.taxes || [])
            .map(
                (tax) =>
                    `<p>${escapeHtml(tax.tax_type)} (${escapeHtml(tax.tax_rate)}%): ${escapeHtml(tax.tax_amount)}</p>`
            )
            .join("");

        const html = `<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <title>Invoice ${escapeHtml(invoice.invoice_number)}</title>
    <style>
        body { font-family: Arial, sans-serif; padding: 24px; color: #222; }
        h1 { margin-bottom: 4px; }
        table { width: 100%; border-collapse: collapse; margin-top: 16px; }
        th, td { border: 1px solid #ccc; padding: 8px; text-align: left; }
        .totals { margin-top: 16px; }
    </style>
</head>
<body>
    <h1>Invoice ${escapeHtml(invoice.invoice_number)}</h1>
    <p>Date: ${escapeHtml(invoice.invoice_date || "-")} | Due: ${escapeHtml(invoice.due_date || "-")} | Status: ${escapeHtml(invoice.status)}</p>
    <h2>${escapeHtml(invoice.supplier_legal_name || "-")}</h2>
    <p>${escapeHtml(invoice.supplier_address || "-")} | GSTIN: ${escapeHtml(invoice.supplier_gstin || "-")} | State: ${escapeHtml(invoice.supplier_state_code || "-")}</p>
    <h3>Bill to: ${escapeHtml(invoice.client_name || "-")}</h3>
    <p>${escapeHtml(invoice.client_billing_address || "-")} | GSTIN: ${escapeHtml(invoice.client_gstin || "-")} | State: ${escapeHtml(invoice.client_state_code || "-")}</p>
    <p>Service: ${escapeHtml(invoice.service_description || "Transportation of Goods by Road")} | HSN/SAC: ${escapeHtml(invoice.hsn_sac || "996791")} | Quantity: ${escapeHtml(invoice.total_quantity || 0)}</p>
    <table>
        <thead>
            <tr>
                <th>Description</th>
                <th>GR/LR</th>
                <th>From - Destination</th>
                <th>Vehicle</th>
                <th>Qty</th>
                <th>Freight</th>
                <th>Detention</th>
                <th>Hamali</th>
                <th>Other</th>
                <th>Touch-point</th>
                <th>Total</th>
            </tr>
        </thead>
        <tbody>${itemRows}</tbody>
    </table>
    <div class="totals">
        <p>Subtotal: ${escapeHtml(invoice.subtotal)}</p>
        ${taxRows || `<p>Tax: ${escapeHtml(invoice.tax_amount)}</p>`}
        <p>Total: ${escapeHtml(invoice.total_amount)}</p>
        <p>Payment received: ${escapeHtml(invoice.cash_received || 0)}</p>
        <p>TDS/other deductions: ${escapeHtml(invoice.payment_deductions || 0)}</p>
        <p>Balance: ${escapeHtml(invoice.balance_amount)}</p>
    </div>
    <script>window.onload = function () { window.print(); };</script>
</body>
</html>`;

        res.setHeader("Content-Type", "text/html; charset=utf-8");
        return res.status(200).send(html);
    } catch (error) {
        return sendError(res, error);
    }
};

const getEligibleLines = async (req, res) => {
    try {
        const companyId = resolveCompanyId(req);
        const clientId = Number(req.query.client_id);
        if (!Number.isInteger(clientId) || clientId < 1) {
            throw new HttpError(400, "client_id query param is required");
        }
        await assertOwned("clients", clientId, companyId, "Client");
        const lines = await invoiceModel.getEligibleLines(companyId, clientId);
        return res.status(200).json({
            success: true,
            client_id: clientId,
            eligible_statuses: invoiceModel.ELIGIBLE_TRIP_STATUSES,
            lines
        });
    } catch (error) {
        return sendError(res, error);
    }
};

const getInvoicePdf = async (req, res) => {
    try {
        const companyId = resolveCompanyId(req);
        const invoice = await invoiceModel.getInvoiceById(req.params.id, companyId);
        if (!invoice) {
            throw new HttpError(404, "Invoice not found");
        }
        if (!PDF_ALLOWED_STATUSES.has(invoice.status)) {
            throw new HttpError(
                400,
                "Approve the invoice before generating PDF (DRAFT/CANCELLED not allowed)"
            );
        }

        let pdf;
        try {
            pdf = await generateInvoicePdf(invoice);
        } catch (error) {
            await invoiceDeliveryModel.createLog({
                company_id: companyId,
                invoice_id: invoice.id,
                event_type: "PDF_GENERATED",
                status: "FAILED",
                details: "Invoice PDF generation failed",
                created_by: req.user?.id
            });
            throw error;
        }

        await invoiceDeliveryModel.createLog({
            company_id: companyId,
            invoice_id: invoice.id,
            event_type: "PDF_GENERATED",
            status: "SUCCESS",
            details: `Generated ${pdf.length} bytes`,
            created_by: req.user?.id
        });
        await writeAudit(
            req,
            "INVOICE_PDF_GENERATED",
            "invoice",
            invoice.id,
            undefined,
            { required: true }
        );

        res.setHeader("Content-Type", "application/pdf");
        res.setHeader(
            "Content-Disposition",
            `inline; filename="invoice-${String(invoice.invoice_number).replace(/[^A-Za-z0-9._-]/g, "_")}.pdf"`
        );
        return res.status(200).send(pdf);
    } catch (error) {
        return sendError(res, error);
    }
};

const emailInvoice = async (req, res) => {
    let invoice;
    let companyId;
    try {
        companyId = resolveCompanyId(req);
        invoice = await invoiceModel.getInvoiceById(req.params.id, companyId);
        if (!invoice) {
            throw new HttpError(404, "Invoice not found");
        }
        if (!["APPROVED", "SENT"].includes(invoice.status)) {
            throw new HttpError(400, "Only approved invoices can be emailed");
        }

        const client = await clientModel.getClientById(invoice.client_id, companyId);
        const recipients = [
            ...new Set(
                [
                    client?.billing_email,
                    ...(client?.email_recipients || [])
                ]
                    .map((email) => String(email || "").trim().toLowerCase())
                    .filter(Boolean)
            )
        ];
        if (!recipients.length) {
            await invoiceDeliveryModel.createLog({
                company_id: companyId,
                invoice_id: invoice.id,
                event_type: "EMAIL_FAILED",
                recipients,
                status: "FAILED",
                details: "No invoice email recipients are configured for this client",
                created_by: req.user?.id
            });
            throw new HttpError(400, "Add at least one invoice email recipient to the client");
        }

        let pdf;
        try {
            pdf = await generateInvoicePdf(invoice);
        } catch (error) {
            await invoiceDeliveryModel.createLog({
                company_id: companyId,
                invoice_id: invoice.id,
                event_type: "PDF_GENERATED",
                status: "FAILED",
                details: "Invoice PDF generation failed during email delivery",
                created_by: req.user?.id
            });
            await invoiceDeliveryModel.createLog({
                company_id: companyId,
                invoice_id: invoice.id,
                event_type: "EMAIL_FAILED",
                recipients,
                status: "FAILED",
                details: "Email was not sent because PDF generation failed",
                created_by: req.user?.id
            });
            throw error;
        }

        await invoiceDeliveryModel.createLog({
            company_id: companyId,
            invoice_id: invoice.id,
            event_type: "PDF_GENERATED",
            status: "SUCCESS",
            details: `Generated ${pdf.length} bytes for email`,
            created_by: req.user?.id
        });

        let delivery;
        try {
            delivery = await sendInvoiceEmail({ invoice, recipients, pdf });
        } catch (error) {
            const smtpDetails =
                error.smtpDetails ||
                error.response ||
                error.message ||
                error.code ||
                "unknown";
            await invoiceDeliveryModel.createLog({
                company_id: companyId,
                invoice_id: invoice.id,
                event_type: "EMAIL_FAILED",
                recipients,
                status: "FAILED",
                details: `SMTP delivery failed: ${String(smtpDetails)
                    .replace(/\s+/g, " ")
                    .trim()
                    .slice(0, 500)}`,
                created_by: req.user?.id
            });
            // EAUTH = Gmail rejected login (app password / account block)
            const hint =
                error.code === "EAUTH"
                    ? " Gmail login rejected — use a valid App Password and allow the account."
                    : "";
            throw new HttpError(
                502,
                `Invoice email delivery failed; check delivery logs.${hint}`
            );
        }

        if (!delivery.configured) {
            await invoiceDeliveryModel.createLog({
                company_id: companyId,
                invoice_id: invoice.id,
                event_type: "EMAIL_FAILED",
                recipients,
                status: "FAILED",
                details: "SMTP is not configured",
                created_by: req.user?.id
            });
            throw new HttpError(503, "Invoice email is unavailable until SMTP is configured");
        }

        await invoiceDeliveryModel.createLog({
            company_id: companyId,
            invoice_id: invoice.id,
            event_type: "EMAIL_SENT",
            recipients,
            status: "SUCCESS",
            details: delivery.messageId || "Email accepted by SMTP server",
            created_by: req.user?.id
        });
        if (invoice.status === "APPROVED") {
            await invoiceModel.updateStatus(
                invoice.id,
                companyId,
                "SENT",
                req.user?.id || null
            );
        }
        await writeAudit(
            req,
            "INVOICE_EMAIL_SENT",
            "invoice",
            invoice.id,
            recipients.join(", "),
            { required: true }
        );

        return res.status(200).json({
            success: true,
            message: "Invoice emailed successfully",
            recipients
        });
    } catch (error) {
        return sendError(res, error);
    }
};

const getInvoiceDeliveryLogs = async (req, res) => {
    try {
        const companyId = resolveCompanyId(req);
        const invoice = await invoiceModel.getInvoiceById(req.params.id, companyId);
        if (!invoice) {
            throw new HttpError(404, "Invoice not found");
        }
        const logs = await invoiceDeliveryModel.getLogs(companyId, invoice.id);
        return res.status(200).json({ success: true, logs });
    } catch (error) {
        return sendError(res, error);
    }
};

module.exports = {
    createInvoice,
    rebillInvoice,
    getInvoices,
    getEligibleLines,
    getInvoiceById,
    updateInvoice,
    deactivateInvoice,
    updateStatus,
    printInvoice,
    getInvoicePdf,
    emailInvoice,
    getInvoiceDeliveryLogs
};
