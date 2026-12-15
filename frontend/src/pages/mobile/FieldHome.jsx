import { useEffect, useState } from "react";
import { Link, useOutletContext } from "react-router-dom";
import { endpoints } from "../../api";
import {
  daysUntil,
  expiryBadgeClass,
  formatExpiryLabel,
  shortExpiryLabel
} from "../../utils/documentExpiry";

export default function FieldHome() {
  const { expiringDocuments = [] } = useOutletContext() || {};
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    endpoints
      .mobileMe()
      .then(setData)
      .catch((e) => setError(e.message));
  }, []);

  if (error) return <p className="error">{error}</p>;
  if (!data) return <p className="muted">Loading profile…</p>;

  const { profile, documents, assigned_vehicle: vehicle } = data;

  return (
    <div className="stack">
      {expiringDocuments.length ? (
        <div className="card stack expiry-alert-card">
          <h3 style={{ margin: 0 }}>Expiry alerts</h3>
          <p className="muted" style={{ margin: 0 }}>
            {expiringDocuments.length} document
            {expiringDocuments.length === 1 ? "" : "s"} need attention (next 30
            days).
          </p>
          <ul className="mobile-list">
            {expiringDocuments.slice(0, 5).map((d) => (
              <li key={`${d.source}-${d.id}`}>
                <div className="mobile-alert-row">
                  <strong>{d.document_type}</strong>
                  <span
                    className={`badge ${
                      d.expired || d.urgency === "expired"
                        ? "badge-danger"
                        : d.urgency === "critical"
                          ? "badge-warn"
                          : "badge-info"
                    }`}
                  >
                    {formatExpiryLabel(d)}
                  </span>
                </div>
                <span className="muted">
                  {d.source}
                  {d.expiry_date
                    ? ` · ${String(d.expiry_date).slice(0, 10)}`
                    : ""}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="card stack">
        <h2 style={{ margin: 0 }}>My profile</h2>
        <p style={{ margin: 0 }}>
          <strong>{profile?.name}</strong>
          <br />
          <span className="muted">{profile?.mobile}</span>
        </p>
        <span className="badge">{profile?.user_type}</span>
      </div>

      <div className="card stack">
        <h3 style={{ margin: 0 }}>Assigned vehicle</h3>
        {vehicle ? (
          <>
            <p style={{ margin: 0 }}>
              <strong>{vehicle.registration_no}</strong>
              <br />
              <span className="muted">
                {[vehicle.make, vehicle.model].filter(Boolean).join(" ") || "—"}
              </span>
            </p>
            <Link className="btn btn-ghost" to="/field/vehicle">
              Vehicle & documents
            </Link>
          </>
        ) : (
          <p className="muted">No active vehicle assignment</p>
        )}
      </div>

      <div className="card stack">
        <h3 style={{ margin: 0 }}>My documents</h3>
        {documents?.length ? (
          <ul className="mobile-list">
            {documents.map((d) => {
              const left = daysUntil(d.expiry_date);
              return (
                <li key={d.id}>
                  <div className="mobile-alert-row">
                    <strong>{d.document_type}</strong>
                    {left != null && left <= 30 ? (
                      <span className={`badge ${expiryBadgeClass(left)}`}>
                        {shortExpiryLabel(left)}
                      </span>
                    ) : null}
                  </div>
                  <span className="muted"> {d.document_number || ""}</span>
                  {d.expiry_date ? (
                    <span className="muted">
                      {" "}
                      · exp {String(d.expiry_date).slice(0, 10)}
                    </span>
                  ) : null}
                  {d.document_url ? (
                    <>
                      {" "}
                      <a
                        href={endpoints.fileUrl(d.document_url)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Open
                      </a>
                    </>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="muted">No documents</p>
        )}
      </div>

      <Link className="btn btn-primary" to="/field/trips">
        My trips
      </Link>
    </div>
  );
}
