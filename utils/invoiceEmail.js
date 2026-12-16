const { SendMailClient } = require("zeptomail");

const safeFilename = (value) =>
    String(value || "invoice").replace(/[^A-Za-z0-9._-]/g, "_");

const formatEmailError = (error) => {
    const parts = [
        error?.code,
        error?.error?.code,
        error?.error?.message,
        error?.message,
        typeof error?.response === "string" ? error.response : null,
        error?.response?.data ? JSON.stringify(error.response.data) : null
    ]
        .filter(Boolean)
        .map((part) => String(part).replace(/\s+/g, " ").trim());
    return parts.join(" | ").slice(0, 500) || "unknown email error";
};

/** @deprecated use formatEmailError */
const formatSmtpError = formatEmailError;

const getZeptoConfig = () => {
    const url = String(process.env.ZEPTOMAIL_URL || "").trim();
    const token = String(process.env.ZEPTOMAIL_TOKEN || "").trim();
    const fromAddress = String(process.env.ZEPTOMAIL_FROM_ADDRESS || "").trim();
    const fromName = String(
        process.env.ZEPTOMAIL_FROM_NAME || "Gurwix"
    ).trim();

    if (!url || !token || !fromAddress) {
        return null;
    }

    return { url, token, fromAddress, fromName };
};

const sendInvoiceEmail = async ({ invoice, recipients, pdf }) => {
    const config = getZeptoConfig();
    if (!config) {
        return { configured: false };
    }

    const client = new SendMailClient({
        url: config.url,
        token: config.token
    });

    const to = (recipients || []).map((email) => ({
        email_address: {
            address: email,
            name: email
        }
    }));

    if (!to.length) {
        const error = new Error("No recipients provided for invoice email");
        error.smtpDetails = error.message;
        throw error;
    }

    const pdfBuffer = Buffer.isBuffer(pdf) ? pdf : Buffer.from(pdf);
    const invoiceNumber = invoice.invoice_number || invoice.id;

    try {
        const resp = await client.sendMail({
            from: {
                address: config.fromAddress,
                name: config.fromName
            },
            to,
            subject: `Invoice ${invoiceNumber}`,
            htmlbody: `<p>Please find attached invoice <strong>${safeFilename(
                invoiceNumber
            )}</strong>.</p>`,
            textbody: `Please find attached invoice ${invoiceNumber}.`,
            attachments: [
                {
                    name: `invoice-${safeFilename(invoiceNumber)}.pdf`,
                    mime_type: "application/pdf",
                    content: pdfBuffer.toString("base64")
                }
            ]
        });

        const messageId =
            resp?.data?.request_id ||
            resp?.request_id ||
            resp?.message ||
            null;

        return { configured: true, messageId };
    } catch (error) {
        error.smtpDetails = formatEmailError(error);
        throw error;
    }
};

module.exports = { sendInvoiceEmail, formatEmailError, formatSmtpError };
