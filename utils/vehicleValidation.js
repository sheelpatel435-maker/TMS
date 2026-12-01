const { HttpError } = require("./httpError");

const VEHICLE_STATUSES = Object.freeze({
    INACTIVE: 0,
    ACTIVE: 1,
    MAINTENANCE: 2
});

const DOCUMENT_TYPES = new Set([
    "RC",
    "INSURANCE",
    "FITNESS",
    "PERMIT",
    "PUC",
    "ROAD_TAX"
]);

const positiveInteger = (value, fieldName) => {
    if (
        (typeof value !== "string" && typeof value !== "number") ||
        !/^[1-9]\d*$/.test(String(value))
    ) {
        throw new HttpError(400, `${fieldName} must be a positive integer`);
    }

    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed)) {
        throw new HttpError(400, `${fieldName} must be a positive integer`);
    }

    return parsed;
};

const vehicleStatus = (value, fallback = VEHICLE_STATUSES.ACTIVE) => {
    if (value === undefined || value === null || value === "") {
        return fallback;
    }

    if (typeof value === "boolean") {
        return value ? VEHICLE_STATUSES.ACTIVE : VEHICLE_STATUSES.INACTIVE;
    }

    if (typeof value === "number" && [0, 1, 2].includes(value)) {
        return value;
    }

    if (typeof value === "string") {
        const normalized = value.trim().toUpperCase();
        if (/^[012]$/.test(normalized)) {
            return Number(normalized);
        }
        if (normalized === "FALSE" || normalized === "NO") {
            return VEHICLE_STATUSES.INACTIVE;
        }
        if (normalized === "TRUE" || normalized === "YES") {
            return VEHICLE_STATUSES.ACTIVE;
        }
        if (Object.prototype.hasOwnProperty.call(VEHICLE_STATUSES, normalized)) {
            return VEHICLE_STATUSES[normalized];
        }
    }

    throw new HttpError(400, "status must be active, inactive, or maintenance");
};

const optionalBoolean = (value, fieldName, fallback = 1) => {
    if (value === undefined || value === null || value === "") {
        return fallback;
    }
    if (value === true || value === 1 || value === "1") {
        return 1;
    }
    if (value === false || value === 0 || value === "0") {
        return 0;
    }
    if (typeof value === "string") {
        const normalized = value.trim().toLowerCase();
        if (normalized === "true" || normalized === "active") return 1;
        if (normalized === "false" || normalized === "inactive") return 0;
    }

    throw new HttpError(400, `${fieldName} must be true or false`);
};

/** Normalize common DB/API date shapes to YYYY-MM-DD (or null). */
const coerceToIsoDateString = (value) => {
    if (value === undefined || value === null || value === "") {
        return null;
    }
    if (value instanceof Date) {
        if (Number.isNaN(value.getTime())) return null;
        const y = value.getFullYear();
        const m = String(value.getMonth() + 1).padStart(2, "0");
        const d = String(value.getDate()).padStart(2, "0");
        return `${y}-${m}-${d}`;
    }
    if (typeof value !== "string" && typeof value !== "number") {
        return null;
    }
    const raw = String(value).trim();
    // ISO datetime / MySQL datetime → date part
    const isoPrefix = raw.match(/^(\d{4}-\d{2}-\d{2})/);
    if (isoPrefix) {
        return isoPrefix[1];
    }
    // DD/MM/YYYY or DD-MM-YYYY
    const dmy = raw.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
    if (dmy) {
        const day = dmy[1].padStart(2, "0");
        const month = dmy[2].padStart(2, "0");
        return `${dmy[3]}-${month}-${day}`;
    }
    return null;
};

const isoDate = (value, fieldName, optional = true) => {
    if (value === undefined || value === null || value === "") {
        if (optional) return null;
        throw new HttpError(400, `${fieldName} is required`);
    }

    const dateValue = coerceToIsoDateString(value);
    if (!dateValue || !/^\d{4}-\d{2}-\d{2}$/.test(dateValue)) {
        throw new HttpError(400, `${fieldName} must be a valid date`);
    }
    const [year, month, day] = dateValue.split("-").map(Number);
    const checkedDate = new Date(Date.UTC(year, month - 1, day));
    if (
        checkedDate.getUTCFullYear() !== year ||
        checkedDate.getUTCMonth() !== month - 1 ||
        checkedDate.getUTCDate() !== day
    ) {
        throw new HttpError(400, `${fieldName} must be a valid date`);
    }
    return dateValue;
};

/** Local calendar: first day of current month as YYYY-MM-DD */
const startOfCurrentMonth = () => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    return `${y}-${m}-01`;
};

/**
 * Trip business rule: start_date cannot be in a previous month
 * (must be on/after the 1st of the current calendar month).
 */
const assertNotBeforeCurrentMonth = (dateValue, fieldName = "start_date") => {
    if (!dateValue) return null;
    const normalized = isoDate(dateValue, fieldName, false);
    const floor = startOfCurrentMonth();
    if (normalized < floor) {
        throw new HttpError(
            400,
            `${fieldName} cannot be before the current month (${floor})`
        );
    }
    return normalized;
};

const documentType = (value) => {
    if (typeof value !== "string") {
        throw new HttpError(400, "Document type is required");
    }

    const normalized = value.trim().toUpperCase().replace(/[\s-]+/g, "_");
    if (!/^[A-Z][A-Z0-9_]{0,49}$/.test(normalized)) {
        throw new HttpError(400, "document_type must be a valid name up to 50 characters");
    }
    return normalized;
};

const validateDocumentDates = (issueDate, expiryDate) => {
    const issue = isoDate(issueDate, "issue_date");
    const expiry = isoDate(expiryDate, "expiry_date");
    if (issue && expiry && expiry < issue) {
        throw new HttpError(400, "expiry_date must be on or after issue_date");
    }
    return { issue_date: issue, expiry_date: expiry };
};

/** Both optional; if both present, end must be on/after start. Returns normalized pair. */
const assertDateOrder = (
    startValue,
    endValue,
    startName = "start_date",
    endName = "end_date",
    { startRequired = false, endRequired = false } = {}
) => {
    const start = isoDate(startValue, startName, !startRequired);
    const end = isoDate(endValue, endName, !endRequired);
    if (start && end && end < start) {
        throw new HttpError(
            400,
            `${endName} cannot be before ${startName} (including earlier months)`
        );
    }
    return { [startName]: start, [endName]: end, start, end };
};

module.exports = {
    VEHICLE_STATUSES,
    DOCUMENT_TYPES,
    positiveInteger,
    vehicleStatus,
    optionalBoolean,
    isoDate,
    coerceToIsoDateString,
    startOfCurrentMonth,
    assertNotBeforeCurrentMonth,
    documentType,
    validateDocumentDates,
    assertDateOrder
};
