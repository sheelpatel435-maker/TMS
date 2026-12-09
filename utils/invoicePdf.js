const PDFDocument = require("pdfkit");

const formatMoney = (value) =>
    Number(value || 0).toLocaleString("en-IN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    });

const generateInvoicePdf = (invoice) =>
    new Promise((resolve, reject) => {
        const document = new PDFDocument({ size: "A4", margin: 48 });
        const chunks = [];

        document.on("data", (chunk) => chunks.push(chunk));
        document.on("error", reject);
        document.on("end", () => resolve(Buffer.concat(chunks)));

        document.fontSize(18).text("TAX INVOICE", { align: "center" });
        document.moveDown();
        document.fontSize(12).text(invoice.supplier_legal_name || "-");
        document.fontSize(9).text(invoice.supplier_address || "-");
        document.text(`GSTIN: ${invoice.supplier_gstin || "-"}`);
        document.text(`State code: ${invoice.supplier_state_code || "-"}`);
        document.moveDown();

        document.fontSize(11).text(`Invoice no: ${invoice.invoice_number}`);
        document.text(`Invoice date: ${invoice.invoice_date || "-"}`);
        document.text(`Due date: ${invoice.due_date || "-"}`);
        document.text(`Status: ${invoice.status}`);
        document.moveDown();

        document.fontSize(12).text("Bill to");
        document.fontSize(10).text(invoice.client_name || "-");
        document.text(invoice.client_billing_address || "-");
        document.text(`GSTIN: ${invoice.client_gstin || "-"}`);
        document.text(`State code: ${invoice.client_state_code || "-"}`);
        document.moveDown();
        document.fontSize(10).text(
            `Service: ${invoice.service_description || "Transportation of Goods by Road"}`
        );
        document.text(`HSN/SAC: ${invoice.hsn_sac || "996791"}`);
        document.text(`Total quantity/load: ${invoice.total_quantity || 0}`);
        if (invoice.payment_terms) {
            document.text(`Payment terms: ${invoice.payment_terms}`);
        }
        document.moveDown();

        for (const [index, item] of (invoice.items || []).entries()) {
            document.fontSize(10).text(
                `${index + 1}. ${item.description || invoice.service_description || "Transportation of Goods by Road"}`
            );
            document.fontSize(8).text(
                [
                    `GR/LR: ${item.gr_lr_number || "-"}`,
                    `Trip: ${item.trip_id || "-"}`,
                    `Bilty: ${item.bilty_id || "-"}`,
                    `From: ${item.from_location || "-"}`,
                    `Destination: ${item.destination || "-"}`,
                    `Vehicle: ${item.vehicle_type || "-"} / ${item.vehicle_number || "-"}`,
                    `Quantity: ${item.quantity ?? "-"}`,
                    `Consignor invoice: ${item.consignor_invoice_number || "-"} / ${item.consignor_invoice_date || "-"}`,
                    `Consignor: ${item.consignor_name || "-"}`,
                    `Reporting: ${item.reporting_date || "-"}`,
                    `Delivery: ${item.delivery_date || "-"}`
                ].join(" | "),
                { width: 500 }
            );
            document.text(
                `Freight ${formatMoney(item.freight)} | Detention ${formatMoney(item.detention)} | Hamali ${formatMoney(item.hamali)} | Other ${formatMoney(item.other_charges)} | Touch-point ${formatMoney(item.touchpoint_charges)}`
            );
            document.text(`Line total: ${formatMoney(item.item_total)}`);
            document.moveDown(0.5);
        }

        document.moveDown();
        document.fontSize(10).text(`Subtotal: ${formatMoney(invoice.subtotal)}`, {
            align: "right"
        });
        for (const tax of invoice.taxes || []) {
            document.text(
                `${tax.tax_type} (${tax.tax_rate}%): ${formatMoney(tax.tax_amount)}`,
                { align: "right" }
            );
        }
        document.fontSize(12).text(`Invoice total: ${formatMoney(invoice.total_amount)}`, {
            align: "right"
        });
        document.text(`Payment received: ${formatMoney(invoice.cash_received)}`, {
            align: "right"
        });
        document.text(`TDS/other deductions: ${formatMoney(invoice.payment_deductions)}`, {
            align: "right"
        });
        document.text(`Outstanding: ${formatMoney(invoice.balance_amount)}`, {
            align: "right"
        });

        document.end();
    });

module.exports = { generateInvoicePdf };
