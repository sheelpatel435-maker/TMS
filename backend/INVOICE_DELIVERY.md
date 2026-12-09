# Invoice delivery setup

Invoice email delivery uses SMTP. Configure these environment variables in the
deployment environment; do not commit credentials:

- `SMTP_HOST`
- `SMTP_PORT` (defaults to `587`)
- `SMTP_SECURE` (`true` for implicit TLS, otherwise `false`)
- `SMTP_FROM`
- `SMTP_USER` and `SMTP_PASSWORD` when the SMTP server requires authentication

Invoices must be approved before they can be emailed. The email action attaches
a generated PDF, records PDF and delivery outcomes, and marks the invoice as
sent only after SMTP accepts the message.

- `GET /api/invoices/:id/pdf` generates and logs an invoice PDF.
- `POST /api/invoices/:id/email` emails the PDF to the client's billing email
  and configured recipients.
- `GET /api/invoices/:id/delivery-logs` lists PDF and email events.

If SMTP is not configured, email attempts are logged as failed and the API
returns `503`. No email credentials are required for PDF generation.
