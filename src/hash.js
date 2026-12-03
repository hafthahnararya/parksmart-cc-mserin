const crypto = require("crypto");

// Fixed field order so the same reading always gives the same hash.
function canonical(r) {
  return JSON.stringify({ slotId: r.slotId, status: r.status, distanceCm: r.distanceCm, timestamp: r.timestamp });
}

const sha256 = (text) => crypto.createHash("sha256").update(text).digest("hex");

module.exports = { canonical, sha256 };
