// Admin-key guard for protected endpoints.
// Accepts the key via ?key=..., x-admin-key header, or JSON body { key }.
const { ADMIN_KEY } = require("../adminKey");

function checkAdminKey(req, res, next) {
  const key = req.query.key || req.headers["x-admin-key"] || req.body.key;
  if (key !== ADMIN_KEY) return res.status(403).json({ error: "Invalid Admin Key" });
  next();
}

module.exports = { checkAdminKey };
