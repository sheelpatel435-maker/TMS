const db = require("../config/db");

const columns = `id, name, legal_name, billing_address, gstin, state_code,
                 contact_phone, billing_email, status, created_at, updated_at`;

const listActive = async () => {
    const [rows] = await db.execute(
        `SELECT id, name, legal_name, billing_address, gstin, state_code,
                contact_phone, billing_email, status
         FROM companies
         WHERE status = 1
         ORDER BY name ASC`
    );

    return rows;
};

const listAll = async () => {
    const [rows] = await db.execute(
        `SELECT ${columns}
         FROM companies
         ORDER BY id DESC`
    );

    return rows;
};

const getById = async (id, connection = null) => {
    const executor = connection || db;
    const [rows] = await executor.execute(
        `SELECT ${columns}
         FROM companies
         WHERE id = ?
         LIMIT 1`,
        [id]
    );

    return rows[0] || null;
};

const findByName = async (name) => {
    const [rows] = await db.execute(
        `SELECT id
         FROM companies
         WHERE name = ?
         LIMIT 1`,
        [name]
    );

    return rows[0] || null;
};

const createCompany = async (name, connection = null, data = {}) => {
    const executor = connection || db;
    const [result] = await executor.execute(
        `INSERT INTO companies
         (name, legal_name, billing_address, gstin, state_code, contact_phone, billing_email, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
        [
            name,
            data.legal_name || null,
            data.billing_address || null,
            data.gstin || null,
            data.state_code || null,
            data.contact_phone || null,
            data.billing_email || null
        ]
    );

    return result.insertId;
};

const updateCompany = async (id, data) => {
    const [result] = await db.execute(
        `UPDATE companies
         SET name = ?,
             legal_name = ?,
             billing_address = ?,
             gstin = ?,
             state_code = ?,
             contact_phone = ?,
             billing_email = ?,
             status = ?
         WHERE id = ?`,
        [
            data.name,
            data.legal_name || null,
            data.billing_address || null,
            data.gstin || null,
            data.state_code || null,
            data.contact_phone || null,
            data.billing_email || null,
            data.status,
            id
        ]
    );

    return result.affectedRows;
};

const deactivateCompany = async (id) => {
    const [result] = await db.execute(
        `UPDATE companies
         SET status = 0
         WHERE id = ?
         AND status = 1`,
        [id]
    );

    return result.affectedRows;
};

module.exports = {
    listActive,
    listAll,
    getById,
    findByName,
    createCompany,
    updateCompany,
    deactivateCompany
};
