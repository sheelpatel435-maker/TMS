export function daysUntil(expiryDate) {
  if (!expiryDate) return null;
  const end = new Date(String(expiryDate).slice(0, 10) + "T00:00:00");
  if (Number.isNaN(end.getTime())) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((end - today) / 86400000);
}

export function expiryBadgeClass(daysLeft) {
  if (daysLeft == null) return "badge-muted";
  if (daysLeft < 0) return "badge-danger";
  if (daysLeft <= 7) return "badge-warn";
  if (daysLeft <= 30) return "badge-info";
  return "badge-muted";
}

export function formatExpiryLabel(doc) {
  const daysLeft =
    doc.days_left != null ? Number(doc.days_left) : daysUntil(doc.expiry_date);
  if (daysLeft == null || Number.isNaN(daysLeft)) {
    return String(doc.expiry_date || "").slice(0, 10) || "—";
  }
  if (daysLeft < 0) {
    const ago = Math.abs(daysLeft);
    return ago === 1 ? "Expired yesterday" : `Expired ${ago} days ago`;
  }
  if (daysLeft === 0) return "Expires today";
  if (daysLeft === 1) return "Expires tomorrow";
  return `Expires in ${daysLeft} days`;
}

export function shortExpiryLabel(daysLeft) {
  if (daysLeft == null) return null;
  if (daysLeft < 0) return "Expired";
  if (daysLeft === 0) return "Today";
  return `${daysLeft}d left`;
}
