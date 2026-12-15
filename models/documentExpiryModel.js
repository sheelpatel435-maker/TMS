const db = require("../config/db");
const { buildMeta } = require("../utils/pagination");

const getExpiringDocuments = async (companyId, days = 30, pagination = { page: 1, limit: 20, offset: 0 }) => {
    const horizon = days === undefined || days === null ? 30 : Number(days);
    const unionSql = `
        SELECT 'vehicle' AS source, id, company_id, vehicle_id AS owner_id,
               document_type, document_number, document_url, expiry_date
        FROM vehicle_documents
        WHERE company_id = ? AND status = 1 AND expiry_date IS NOT NULL
          AND expiry_date <= DATE_ADD(CURDATE(), INTERVAL ? DAY)
        UNION ALL
        SELECT 'driver' AS source, id, company_id, driver_id AS owner_id,
               document_type, document_number, document_url, expiry_date
        FROM driver_documents
        WHERE company_id = ? AND status = 1 AND expiry_date IS NOT NULL
          AND expiry_date <= DATE_ADD(CURDATE(), INTERVAL ? DAY)
        UNION ALL
        SELECT 'helper' AS source, id, company_id, helper_id AS owner_id,
               document_type, document_number, document_url, expiry_date
        FROM helper_documents
        WHERE company_id = ? AND status = 1 AND expiry_date IS NOT NULL
          AND expiry_date <= DATE_ADD(CURDATE(), INTERVAL ? DAY)
    `;
    const params = [companyId, horizon, companyId, horizon, companyId, horizon];

    const [countRows] = await db.execute(
        `SELECT COUNT(*) AS total FROM (${unionSql}) expiring_documents`,
        params
    );
    const [rows] = await db.execute(
        `SELECT source, id, company_id, owner_id, document_type,
                document_number, document_url, expiry_date
         FROM (${unionSql}) expiring_documents
         ORDER BY expiry_date ASC, source ASC, id ASC
         LIMIT ? OFFSET ?`,
        [...params, pagination.limit, pagination.offset]
    );
    const total = Number(countRows[0]?.total || 0);

    return {
        rows,
        pagination: buildMeta(pagination.page, pagination.limit, total)
    };
};

/**
 * Driver/Helper scoped expiry: own documents + assigned vehicle documents.
 */
const getMyExpiringDocuments = async ({
    companyId,
    role,
    staffId,
    vehicleId = null,
    days = 30
}) => {
    const horizon = days === undefined || days === null ? 30 : Number(days);
    const parts = [];
    const params = [];

    if (role === "DRIVER") {
        parts.push(`
            SELECT 'driver' AS source, id, company_id, driver_id AS owner_id,
                   document_type, document_number, document_url, expiry_date,
                   DATEDIFF(expiry_date, CURDATE()) AS days_left
            FROM driver_documents
            WHERE company_id = ? AND driver_id = ? AND status = 1
              AND expiry_date IS NOT NULL
              AND expiry_date <= DATE_ADD(CURDATE(), INTERVAL ? DAY)
        `);
        params.push(companyId, staffId, horizon);
    } else if (role === "HELPER") {
        parts.push(`
            SELECT 'helper' AS source, id, company_id, helper_id AS owner_id,
                   document_type, document_number, document_url, expiry_date,
                   DATEDIFF(expiry_date, CURDATE()) AS days_left
            FROM helper_documents
            WHERE company_id = ? AND helper_id = ? AND status = 1
              AND expiry_date IS NOT NULL
              AND expiry_date <= DATE_ADD(CURDATE(), INTERVAL ? DAY)
        `);
        params.push(companyId, staffId, horizon);
    }

    if (vehicleId) {
        parts.push(`
            SELECT 'vehicle' AS source, id, company_id, vehicle_id AS owner_id,
                   document_type, document_number, document_url, expiry_date,
                   DATEDIFF(expiry_date, CURDATE()) AS days_left
            FROM vehicle_documents
            WHERE company_id = ? AND vehicle_id = ? AND status = 1
              AND expiry_date IS NOT NULL
              AND expiry_date <= DATE_ADD(CURDATE(), INTERVAL ? DAY)
        `);
        params.push(companyId, vehicleId, horizon);
    }

    if (!parts.length) {
        return [];
    }

    const [rows] = await db.execute(
        `${parts.join(" UNION ALL ")}
         ORDER BY expiry_date ASC, source ASC, id ASC`,
        params
    );

    return rows.map((row) => {
        const daysLeft = Number(row.days_left);
        return {
            ...row,
            days_left: daysLeft,
            expired: daysLeft < 0,
            urgency: daysLeft < 0 ? "expired" : daysLeft <= 7 ? "critical" : "warning"
        };
    });
};

module.exports = {
    getExpiringDocuments,
    getMyExpiringDocuments
};
