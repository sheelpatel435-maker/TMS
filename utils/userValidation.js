const { HttpError } = require("./httpError");

const normalizeMobile = (value) => {
    let mobile = String(value || "").trim();
    mobile = mobile.replace(/[\s-]/g, "");

    if (mobile.startsWith("+91")) {
        mobile = mobile.slice(3);
    }

    return mobile.replace(/\+/g, "");
};

const validateMobile = (value) => /^\d{10,15}$/.test(normalizeMobile(value));

const validateEmail = (value) =>
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || "").trim());

const requireValidMobile = (value) => {
    const mobile = normalizeMobile(value);

    if (!validateMobile(mobile)) {
        throw new HttpError(400, "A valid mobile number with 10 to 15 digits is required");
    }

    return mobile;
};

const normalizeEmail = (value) => String(value || "").trim().toLowerCase();

const requireValidEmail = (value) => {
    const email = normalizeEmail(value);

    if (email && !validateEmail(email)) {
        throw new HttpError(400, "A valid email address is required");
    }

    return email || null;
};

/** Optional mobile — empty ok; if present must be valid. */
const optionalValidMobile = (value) => {
    if (value === undefined || value === null || String(value).trim() === "") {
        return null;
    }
    return requireValidMobile(value);
};

/** Optional email — empty ok; if present must be valid. */
const optionalValidEmail = (value) => {
    if (value === undefined || value === null || String(value).trim() === "") {
        return null;
    }
    return requireValidEmail(value);
};

const normalizeGst = (value) =>
    String(value || "")
        .trim()
        .toUpperCase()
        .replace(/\s+/g, "");

const validateGst = (value) =>
    /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(normalizeGst(value));

/** Optional GST — empty ok; if present must match Indian GSTIN pattern. */
const optionalValidGst = (value) => {
    if (value === undefined || value === null || String(value).trim() === "") {
        return null;
    }
    const gst = normalizeGst(value);
    if (!validateGst(gst)) {
        throw new HttpError(400, "A valid 15-character GSTIN is required");
    }
    return gst;
};

module.exports = {
    normalizeMobile,
    validateMobile,
    requireValidMobile,
    optionalValidMobile,
    normalizeEmail,
    validateEmail,
    requireValidEmail,
    optionalValidEmail,
    normalizeGst,
    validateGst,
    optionalValidGst
};
