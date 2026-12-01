const tripFinalReportModel = require("../models/tripFinalReportModel");
const { parsePagination } = require("../utils/pagination");
const { sendError, HttpError } = require("../utils/httpError");
const {
    isMissing,
    assertDateOrder,
    requireNonNegativeNumber
} = require("../utils/validation");
const { assertOwned, resolveCompanyId } = require("../utils/companyScope");
const { isAllowedStatus } = require("../utils/statusTransitions");
const { writeAudit } = require("../utils/audit");

const SETTLEMENT_READY = new Set([
    "DELIVERED",
    "FINAL_REPORT_SUBMITTED",
    "VERIFIED",
    "COMPLETED"
]);

const createReport = async (req, res) => {
    try {
        const {
            trip_id,
            report_no,
            final_odometer_start,
            final_odometer_end,
            total_distance_km,
            loading_date,
            unloading_date,
            remarks
        } = req.body;

        if (isMissing(trip_id) || isMissing(report_no)) {
            throw new HttpError(400, "trip_id and report_no are required");
        }

        const companyId = resolveCompanyId(req);
        const trip = await assertOwned("trips", trip_id, companyId, "Trip");

        if (!SETTLEMENT_READY.has(trip.status) && trip.status !== "IN_TRANSIT") {
            if (["DRAFT", "CANCELLED", "CLOSED"].includes(trip.status)) {
                throw new HttpError(
                    400,
                    "Final report cannot be submitted for this trip status"
                );
            }
        }

        const { start: normalizedLoading, end: normalizedUnloading } =
            assertDateOrder(
                loading_date,
                unloading_date,
                "loading_date",
                "unloading_date"
            );

        const odoStart = requireNonNegativeNumber(
            final_odometer_start,
            "final_odometer_start",
            { optional: true }
        );
        const odoEnd = requireNonNegativeNumber(
            final_odometer_end,
            "final_odometer_end",
            { optional: true }
        );
        if (odoStart != null && odoEnd != null && odoEnd < odoStart) {
            throw new HttpError(
                400,
                "final_odometer_end must be on or after final_odometer_start"
            );
        }

        const distance = requireNonNegativeNumber(
            total_distance_km,
            "total_distance_km",
            { optional: true }
        );
        const loadedQty = requireNonNegativeNumber(
            req.body.loaded_quantity,
            "loaded_quantity",
            { optional: true }
        );

        const reportId = await tripFinalReportModel.createReport({
            company_id: companyId,
            trip_id,
            report_no: String(report_no).trim(),
            final_odometer_start: odoStart,
            final_odometer_end: odoEnd,
            total_distance_km: distance,
            loading_date: normalizedLoading,
            unloading_date: normalizedUnloading,
            remarks,
            loaded_quantity: loadedQty,
            submitted_by: req.user.id
        });

        await writeAudit(req, "FINAL_REPORT_CREATED", "trip_final_report", reportId);

        return res.status(201).json({
            success: true,
            message: "Trip final report submitted successfully",
            report_id: reportId
        });
    } catch (error) {
        return sendError(res, error);
    }
};

const getReports = async (req, res) => {
    try {
        const { rows: reports, pagination } = await tripFinalReportModel.getReports(
            resolveCompanyId(req),
            parsePagination(req.query)
        );

        return res.status(200).json({
            success: true,
            reports,
            pagination
        });
    } catch (error) {
        return sendError(res, error);
    }
};

const getReportById = async (req, res) => {
    try {
        const report = await tripFinalReportModel.getReportById(
            req.params.id,
            resolveCompanyId(req)
        );

        if (!report) {
            throw new HttpError(404, "Final report not found");
        }

        return res.status(200).json({
            success: true,
            report
        });
    } catch (error) {
        return sendError(res, error);
    }
};

const updateStatus = async (req, res) => {
    try {
        const { status } = req.body;

        if (!isAllowedStatus("finalReport", status) || status === "SUBMITTED") {
            throw new HttpError(400, "Status must be VERIFIED or REJECTED");
        }

        await tripFinalReportModel.updateStatus(
            req.params.id,
            resolveCompanyId(req),
            status,
            req.user.id
        );

        await writeAudit(req, "FINAL_REPORT_STATUS_UPDATED", "trip_final_report", req.params.id);

        return res.status(200).json({
            success: true,
            message: `Final report ${status.toLowerCase()} successfully`
        });
    } catch (error) {
        return sendError(res, error);
    }
};

module.exports = {
    createReport,
    getReports,
    getReportById,
    updateStatus
};
