const nodemailer = require("nodemailer");

const safeFilename = (value) =>
    String(value || "invoice").replace(/[^A-Za-z0-9._-]/g, "_");

const getTransporter = () => {
    const host = process.env.SMTP_HOST;
    const port = Number(process.env.SMTP_PORT || 587);
    const from = process.env.SMTP_FROM || process.env.SMTP_USER;

    if (!host || !Number.isInteger(port) || port < 1 || port > 65535 || !from) {
        return null;
    }

    const auth =
        process.env.SMTP_USER && process.env.SMTP_PASSWORD
            ? {
                  user: process.env.SMTP_USER,
                  pass: process.env.SMTP_PASSWORD
              }
            : undefined;

    return {
        transporter: nodemailer.createTransport({
            host,
            port,
            secure: String(process.env.SMTP_SECURE || "").toLowerCase() === "true",
            auth,
            connectionTimeout: 10000,
            greetingTimeout: 10000,
            socketTimeout: 30000
        }),
        from
    };
};

const sendInvoiceEmail = async ({ invoice, recipients, pdf }) => {
    const configuration = getTransporter();
    if (!configuration) {
        return { configured: false };
    }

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
};

module.exports = { sendInvoiceEmail };
