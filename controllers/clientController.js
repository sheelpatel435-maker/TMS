const clientModel = require("../models/clientModel");
const { parsePagination } = require("../utils/pagination");
const { sendError, HttpError } = require("../utils/httpError");
const { firstPresent, isMissing } = require("../utils/validation");
const {
    optionalValidMobile,
    optionalValidEmail,
    optionalValidGst
} = require("../utils/userValidation");
const { resolveCompanyId } = require("../utils/companyScope");
const { parseListFilters } = require("../utils/queryFilters");
const { writeAudit } = require("../utils/audit");

const normalizeRecipients = (value) => {
    if (!Array.isArray(value)) {
        throw new HttpError(400, "email_recipients must be an array of email addresses");
    }

    return [...new Set(value.map((item) => optionalValidEmail(item)).filter(Boolean))];
};

const normalizeStateCode = (value, gstNumber = null) => {
    if (isMissing(value)) {
        return gstNumber ? String(gstNumber).slice(0, 2) : null;
    }
    const stateCode = String(value).trim();
    if (!/^\d{2}$/.test(stateCode)) {
        throw new HttpError(400, "state_code must contain two digits");
    }
    return stateCode;
};

const normalizeTaxSettings = (taxPreference, taxRate) => {
    const preference = String(taxPreference || "AUTO").trim().toUpperCase();
    if (!["AUTO", "INTRA_STATE", "INTER_STATE", "EXEMPT"].includes(preference)) {
        throw new HttpError(
            400,
            "tax_preference must be AUTO, INTRA_STATE, INTER_STATE or EXEMPT"
        );
    }

    const rate = taxRate === undefined || taxRate === null || taxRate === ""
        ? 0
        : Number(taxRate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
        throw new HttpError(400, "tax_rate must be between 0 and 100");
    }
    return { tax_preference: preference, tax_rate: rate };
};

const getClients = async (req, res) => {
    try {
        const companyId = resolveCompanyId(req);
        const { rows: clients, pagination } = await clientModel.getClients(
            companyId,
            parsePagination(req.query),
            parseListFilters(req.query)
        );

        return res.status(200).json({
            success: true,
            clients,
            pagination
        });
    } catch (error) {
        return sendError(res, error);
    }
};

const getClientById = async (req, res) => {
    try {
        const companyId = resolveCompanyId(req);
        const client = await clientModel.getClientById(req.params.id, companyId);

        if (!client) {
            throw new HttpError(404, "Client not found");
        }

        return res.status(200).json({
            success: true,
            client
        });
    } catch (error) {
        return sendError(res, error);
    }
};

const createClient = async (req, res) => {
    try {
        const companyId = resolveCompanyId(req);
        const name = firstPresent(req.body.name, req.body.client_name);

        if (isMissing(name)) {
            throw new HttpError(400, "Client name is required");
        }

        const mobile = optionalValidMobile(req.body.mobile);
        const gstNumber = optionalValidGst(req.body.gst_number);
        const email = optionalValidEmail(req.body.email);
        const billingEmail = optionalValidEmail(req.body.billing_email);
        const stateCode = normalizeStateCode(
            req.body.state_code || req.body.state,
            gstNumber
        );
        const { tax_preference, tax_rate } = normalizeTaxSettings(
            req.body.tax_preference,
            req.body.tax_rate
        );
        const paymentTermsDays = req.body.payment_terms_days === undefined
            ? 0
            : Number(req.body.payment_terms_days);

        if (
            !Number.isInteger(paymentTermsDays) ||
            paymentTermsDays < 0 ||
            paymentTermsDays > 3650
        ) {
            throw new HttpError(400, "payment_terms_days must be an integer from 0 to 3650");
        }

        if (mobile) {
            const byMobile = await clientModel.findClientByMobile(companyId, mobile);
            if (byMobile) {
                throw new HttpError(409, "Client with this mobile number already exists");
            }
        }

        if (gstNumber) {
            const byGst = await clientModel.findClientByGst(companyId, gstNumber);
            if (byGst) {
                throw new HttpError(409, "Client with this GST number already exists");
            }
        }

        const id = await clientModel.createClient(companyId, {
            ...req.body,
            name,
            mobile,
            email,
            billing_email: billingEmail,
            gst_number: gstNumber,
            state_code: stateCode,
            payment_terms_days: paymentTermsDays,
            tax_preference,
            tax_rate,
            email_recipients:
                req.body.email_recipients === undefined
                    ? []
                    : normalizeRecipients(req.body.email_recipients)
        });
        await writeAudit(req, "CLIENT_CREATED", "client", id);

        return res.status(201).json({
            success: true,
            message: "Client created successfully",
            id
        });
    } catch (error) {
        return sendError(res, error);
    }
};

const updateClient = async (req, res) => {
    try {
        const companyId = resolveCompanyId(req);
        const existing = await clientModel.getClientById(req.params.id, companyId);

        if (!existing) {
            throw new HttpError(404, "Client not found");
        }

        const name = firstPresent(req.body.name, req.body.client_name, existing.name);

        if (isMissing(name)) {
            throw new HttpError(400, "Client name is required");
        }

        const mobile =
            req.body.mobile !== undefined
                ? optionalValidMobile(req.body.mobile)
                : existing.mobile;
        const gstNumber =
            req.body.gst_number !== undefined
                ? optionalValidGst(req.body.gst_number)
                : existing.gst_number;
        const email =
            req.body.email !== undefined
                ? optionalValidEmail(req.body.email)
                : existing.email;
        const billingEmail =
            req.body.billing_email !== undefined
                ? optionalValidEmail(req.body.billing_email)
                : existing.billing_email;
        const stateValue =
            req.body.state_code !== undefined
                ? req.body.state_code
                : req.body.state !== undefined
                    ? req.body.state
                    : req.body.gst_number !== undefined && gstNumber
                        ? String(gstNumber).slice(0, 2)
                        : existing.state_code;
        const stateCode = normalizeStateCode(stateValue, gstNumber);
        const { tax_preference, tax_rate } = normalizeTaxSettings(
            req.body.tax_preference === undefined
                ? existing.tax_preference
                : req.body.tax_preference,
            req.body.tax_rate === undefined ? existing.tax_rate : req.body.tax_rate
        );
        const paymentTermsDays =
            req.body.payment_terms_days === undefined
                ? Number(existing.payment_terms_days) || 0
                : Number(req.body.payment_terms_days);
        if (
            !Number.isInteger(paymentTermsDays) ||
            paymentTermsDays < 0 ||
            paymentTermsDays > 3650
        ) {
            throw new HttpError(400, "payment_terms_days must be an integer from 0 to 3650");
        }

        if (mobile) {
            const byMobile = await clientModel.findClientByMobile(
                companyId,
                mobile,
                req.params.id
            );
            if (byMobile) {
                throw new HttpError(409, "Client with this mobile number already exists");
            }
        }

        if (gstNumber) {
            const byGst = await clientModel.findClientByGst(
                companyId,
                gstNumber,
                req.params.id
            );
            if (byGst) {
                throw new HttpError(409, "Client with this GST number already exists");
            }
        }

        const updated = await clientModel.updateClient(req.params.id, companyId, {
            name,
            mobile,
            email,
            contact_person:
                req.body.contact_person !== undefined
                    ? String(req.body.contact_person || "").trim() || null
                    : existing.contact_person,
            billing_email: billingEmail,
            address:
                req.body.address !== undefined ? req.body.address : existing.address,
            billing_address:
                req.body.billing_address !== undefined
                    ? req.body.billing_address
                    : existing.billing_address || existing.address,
            gst_number: gstNumber,
            state_code: stateCode,
            payment_terms:
                req.body.payment_terms !== undefined
                    ? req.body.payment_terms
                    : existing.payment_terms,
            payment_terms_days: paymentTermsDays,
            tax_preference,
            tax_rate,
            hsn_sac:
                req.body.hsn_sac !== undefined
                    ? String(req.body.hsn_sac || "").trim() || "996791"
                    : existing.hsn_sac || "996791",
            email_recipients:
                req.body.email_recipients === undefined
                    ? undefined
                    : normalizeRecipients(req.body.email_recipients),
            status: req.body.status !== undefined ? req.body.status : existing.status
        });

        if (!updated) {
            throw new HttpError(404, "Client not found");
        }

        await writeAudit(req, "CLIENT_UPDATED", "client", req.params.id);

        return res.status(200).json({
            success: true,
            message: "Client updated successfully"
        });
    } catch (error) {
        return sendError(res, error);
    }
};

const deactivateClient = async (req, res) => {
    try {
        const companyId = resolveCompanyId(req);
        const updated = await clientModel.deactivateClient(req.params.id, companyId);

        if (!updated) {
            throw new HttpError(404, "Client not found");
        }

        await writeAudit(req, "CLIENT_DEACTIVATED", "client", req.params.id);

        return res.status(200).json({
            success: true,
            message: "Client deactivated successfully"
        });
    } catch (error) {
        return sendError(res, error);
    }
};

module.exports = {
    getClients,
    getClientById,
    createClient,
    updateClient,
    deactivateClient
};
