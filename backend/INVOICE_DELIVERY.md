# Invoice delivery setup

Invoice email delivery uses **ZeptoMail** (Zoho CPaaS). Configure these
environment variables in the deployment environment; do not commit credentials:

- `ZEPTOMAIL_URL` (e.g. `https://cpaas.zoho.in/v1.1/email`)
- `ZEPTOMAIL_TOKEN` (full value including `Zoho-enczapikey ` prefix)
- `ZEPTOMAIL_FROM_ADDRESS` (verified sender, e.g. `noreply@gurwix.com`)
- `ZEPTOMAIL_FROM_NAME` (display name, e.g. `Gurwix`)

Invoices must be approved before they can be emailed. The email action attaches
a generated PDF, records PDF and delivery outcomes, and marks the invoice as
sent only after ZeptoMail accepts the message.

- `GET /api/invoices/:id/pdf` generates and logs an invoice PDF.
- `POST /api/invoices/:id/email` emails the PDF to the client's billing email
  and configured recipients.
- `GET /api/invoices/:id/delivery-logs` lists PDF and email events.

If ZeptoMail is not configured, email attempts are logged as failed and the API
returns `503`. No email credentials are required for PDF generation.
