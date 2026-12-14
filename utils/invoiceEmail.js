const nodemailer = require("nodemailer");

const safeFilename = (value) =>
    String(value || "invoice").replace(/[^A-Za-z0-9._-]/g, "_");

const smtpPassword = () =>
    String(process.env.SMTP_PASSWORD || "")
        .replace(/\s+/g, "")
        .trim();

const formatSmtpError = (error) => {
    const parts = [
        error?.code,
        error?.responseCode,
        error?.response || error?.message
    ]
        .filter(Boolean)
        .map((part) => String(part).replace(/\s+/g, " ").trim());
    return parts.join(" | ").slice(0, 500) || "unknown SMTP error";
};

const getTransporter = () => {
    const host = process.env.SMTP_HOST;
    const port = Number(process.env.SMTP_PORT || 587);
    const from = process.env.SMTP_FROM || process.env.SMTP_USER;
    const user = process.env.SMTP_USER;
    const pass = smtpPassword();

    if (!host || !Number.isInteger(port) || port < 1 || port > 65535 || !from) {
        return null;
    }

    const auth = user && pass ? { user, pass } : undefined;
    const secure =
        String(process.env.SMTP_SECURE || "").toLowerCase() === "true" ||
        port === 465;

    return {
        transporter: nodemailer.createTransport({
            host,
            port,
            secure,
            requireTLS: !secure && port === 587,
            auth,
            connectionTimeout: 15000,
            greetingTimeout: 15000,
            socketTimeout: 30000,
            tls: {
                minVersion: "TLSv1.2"
            }
        }),
        from
    };
};

const sendInvoiceEmail = async ({ invoice, recipients, pdf }) => {
    const configuration = getTransporter();
    if (!configuration) {
        return { configured: false };
    }

    try {
        const info = await configuration.transporter.sendMail({
            from: configuration.from,
            to: recipients,
            subject: `Invoice ${invoice.invoice_number}`,
            text: `Please find attached invoice ${invoice.invoice_number}.`,
            attachments: [
                {
                    filename: `invoice-${safeFilename(invoice.invoice_number)}.pdf`,
                    content: pdf,
                    contentType: "application/pdf"
                }
            ]
        });

        return { configured: true, messageId: info.messageId || null };
    } catch (error) {
        error.smtpDetails = formatSmtpError(error);
        throw error;
    }
};

module.exports = { sendInvoiceEmail, formatSmtpError };
