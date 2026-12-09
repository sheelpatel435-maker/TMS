const db = require("../config/db");
const { paginatedSelect } = require("../utils/pagination");
const { toTinyIntStatus, firstPresent } = require("../utils/validation");
const { buildListWhere } = require("../utils/queryFilters");

const CLIENT_COLUMNS = `id, company_id, name, mobile, email, contact_person,
                        billing_email, address, billing_address, gst_number, state_code,
                        payment_terms, payment_terms_days, tax_preference, tax_rate,
                        hsn_sac, status, created_at, updated_at`;

const attachEmailRecipients = async (companyId, clients, executor = db) => {
    if (!clients.length) return clients;

    const ids = clients.map((client) => client.id);
    const placeholders = ids.map(() => "?").join(", ");
    const [rows] = await executor.execute(
        `SELECT client_id, email
         FROM client_email_recipients
         WHERE company_id = ? AND client_id IN (${placeholders})
         ORDER BY email ASC`,
        [companyId, ...ids]
    );
    const byClient = new Map();
    for (const row of rows) {
        const recipients = byClient.get(String(row.client_id)) || [];
        recipients.push(row.email);
        byClient.set(String(row.client_id), recipients);
    }

    return clients.map((client) => ({
        ...client,
        email_recipients: byClient.get(String(client.id)) || []
    }));
};

const replaceEmailRecipients = async (executor, companyId, clientId, emails) => {
    await executor.execute(
        `DELETE FROM client_email_recipients
         WHERE company_id = ? AND client_id = ?`,
        [companyId, clientId]
    );

    for (const email of emails || []) {
        await executor.execute(
            `INSERT INTO client_email_recipients (company_id, client_id, email)
             VALUES (?, ?, ?)`,
            [companyId, clientId, email]
        );
    }
};

const getClients = async (companyId, pagination, filters = {}) => {
    const { where, params } = buildListWhere({
        companyId,
        filters,
        searchColumns: [
            "name",
            "contact_person",
            "mobile",
            "gst_number",
            "billing_email"
        ],
        numericStatus: true
    });

    const result = await paginatedSelect(db, {
        table: "clients",
        columns: CLIENT_COLUMNS,
        where,
        params,
        pagination
    });
    result.rows = await attachEmailRecipients(companyId, result.rows);
    return result;
};

const getClientById = async (id, companyId) => {
    const [rows] = await db.execute(
        `SELECT ${CLIENT_COLUMNS}
         FROM clients
         WHERE id = ? AND company_id = ?
         LIMIT 1`,
        [id, companyId]
    );

    if (!rows[0]) return null;
    return (await attachEmailRecipients(companyId, rows))[0];
};

const findClientByGst = async (companyId, gstNumber, excludeId = null) => {
    if (!gstNumber) {
        return null;
    }

    const params = [companyId, gstNumber];
    let sql = `SELECT ${CLIENT_COLUMNS}
               FROM clients
               WHERE company_id = ? AND gst_number = ?`;

    if (excludeId) {
        sql += " AND id <> ?";
        params.push(excludeId);
    }

    sql += " LIMIT 1";
    const [rows] = await db.execute(sql, params);
    return rows[0] || null;
};

const findClientByMobile = async (companyId, mobile, excludeId = null) => {
    if (!mobile) {
        return null;
    }

    const params = [companyId, mobile];
    let sql = `SELECT ${CLIENT_COLUMNS}
               FROM clients
               WHERE company_id = ? AND mobile = ?`;

    if (excludeId) {
        sql += " AND id <> ?";
        params.push(excludeId);
    }

    sql += " LIMIT 1";
    const [rows] = await db.execute(sql, params);
    return rows[0] || null;
};

const createClient = async (companyId, data) => {
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();
        const [result] = await connection.execute(
            `INSERT INTO clients
            (
                company_id, name, mobile, email, contact_person, billing_email,
                address, billing_address, gst_number, state_code, payment_terms,
                payment_terms_days, tax_preference, tax_rate, hsn_sac, status
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                companyId,
                firstPresent(data.name, data.client_name),
                data.mobile || null,
                data.email || null,
                data.contact_person || null,
                data.billing_email || data.email || null,
                data.address || null,
                data.billing_address || data.address || null,
                data.gst_number || null,
                data.state_code || data.state || null,
                data.payment_terms || null,
                Number(data.payment_terms_days) || 0,
                data.tax_preference || "AUTO",
                Number(data.tax_rate) || 0,
                data.hsn_sac || "996791",
                toTinyIntStatus(data.status, 1)
            ]
        );
        await replaceEmailRecipients(
            connection,
            companyId,
            result.insertId,
            data.email_recipients
        );
        await connection.commit();
        return result.insertId;
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

const updateClient = async (id, companyId, data) => {
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();
        const [clientRows] = await connection.execute(
            `SELECT id
             FROM clients
             WHERE id = ? AND company_id = ?
             LIMIT 1
             FOR UPDATE`,
            [id, companyId]
        );
        if (!clientRows.length) {
            await connection.rollback();
            return 0;
        }

        const [result] = await connection.execute(
            `UPDATE clients
             SET name = ?,
                 mobile = ?,
                 email = ?,
                 contact_person = ?,
                 billing_email = ?,
                 address = ?,
                 billing_address = ?,
                 gst_number = ?,
                 state_code = ?,
                 payment_terms = ?,
                 payment_terms_days = ?,
                 tax_preference = ?,
                 tax_rate = ?,
                 hsn_sac = ?,
                 status = ?
             WHERE id = ? AND company_id = ?`,
            [
                firstPresent(data.name, data.client_name),
                data.mobile || null,
                data.email || null,
                data.contact_person || null,
                data.billing_email || data.email || null,
                data.address || null,
                data.billing_address || data.address || null,
                data.gst_number || null,
                data.state_code || data.state || null,
                data.payment_terms || null,
                Number(data.payment_terms_days) || 0,
                data.tax_preference || "AUTO",
                Number(data.tax_rate) || 0,
                data.hsn_sac || "996791",
                toTinyIntStatus(data.status, 1),
                id,
                companyId
            ]
        );

        if (data.email_recipients !== undefined) {
            await replaceEmailRecipients(
                connection,
                companyId,
                id,
                data.email_recipients
            );
        }

        await connection.commit();
        return result.affectedRows || 1;
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

const deactivateClient = async (id, companyId) => {
    const [result] = await db.execute(
        `UPDATE clients
         SET status = 0
         WHERE id = ? AND company_id = ?`,
        [id, companyId]
    );

    return result.affectedRows;
};

module.exports = {
    getClients,
    getClientById,
    findClientByGst,
    findClientByMobile,
    createClient,
    updateClient,
    deactivateClient
};
