const auditLogModel = require("../models/auditLogModel");
const { parsePagination } = require("../utils/pagination");
const { sendError } = require("../utils/httpError");
const { resolveCompanyId } = require("../utils/companyScope");

const getAuditLogs = async (req, res) => {
    try {
        // Always session company only — never cross-tenant (incl. Super Admin)
        const companyId = resolveCompanyId(req);

        const { rows: logs, pagination } = await auditLogModel.getAuditLogs(
            companyId,
            parsePagination(req.query)
        );

        return res.status(200).json({
            success: true,
            company_id: companyId,
            logs,
            pagination
        });
    } catch (error) {
        return sendError(res, error);
    }
};

module.exports = {
    getAuditLogs
};
