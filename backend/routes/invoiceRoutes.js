const express = require("express");
const router = express.Router();

const authMiddleware = require("../../middleware/authMiddleware");
const requireModule = require("../../middleware/requireModule");
const controller = require("../../controllers/invoiceController");

router.use(authMiddleware);

router.post("/", requireModule("Invoices", "can_create"), controller.createInvoice);
router.post("/rebill", requireModule("Invoices", "can_approve"), controller.rebillInvoice);
router.get("/", requireModule("Invoices", "can_view"), controller.getInvoices);
router.get(
    "/eligible-lines",
    requireModule("Invoices", "can_view"),
    controller.getEligibleLines
);
router.get("/:id/delivery-logs", requireModule("Invoices", "can_view"), controller.getInvoiceDeliveryLogs);
router.get("/:id/pdf", requireModule("Invoices", "can_view"), controller.getInvoicePdf);
router.post("/:id/email", requireModule("Invoices", "can_approve"), controller.emailInvoice);
router.get("/:id/print", requireModule("Invoices", "can_view"), controller.printInvoice);
router.get("/:id", requireModule("Invoices", "can_view"), controller.getInvoiceById);
router.put("/:id", requireModule("Invoices", "can_update"), controller.updateInvoice);
router.delete("/:id", requireModule("Invoices", "can_delete"), controller.deactivateInvoice);
router.patch("/:id/status", requireModule("Invoices", "can_approve"), controller.updateStatus);

module.exports = router;
