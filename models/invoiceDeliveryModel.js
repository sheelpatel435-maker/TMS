const db = require("../config/db");

const createLog = async (data) => {
    const [result] = await db.execute(
        `INSERT INTO invoice_delivery_logs
         (company_id, invoice_id, event_type, recipients, status, details, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
            data.company_id,
            data.invoice_id,
            data.event_type,
            data.recipients ? JSON.stringify(data.recipients) : null,
            data.status,
            data.details || null,
            data.created_by || null
        ]
    );
    return result.insertId;
};

const getLogs = async (companyId, invoiceId) => {
    const [rows] = await db.execute(
        `SELECT id, invoice_id, event_type, recipients, status, details,
                created_by, created_at
         FROM invoice_delivery_logs
         WHERE company_id = ? AND invoice_id = ?
         ORDER BY id DESC`,
        [companyId, invoiceId]
    );
    return rows;
};

module.exports = {
    createLog,
    getLogs
};
