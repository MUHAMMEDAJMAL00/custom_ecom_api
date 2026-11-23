"use strict";

const { AUDIENCES } = require("../config/constants");
const { verifyToken, bearer } = require("../utils/tokens");

const deny = (res, status, message) => res.status(status).json({ success: false, message });

/**
 * Seller sign-in check for /seller-auth/me and /seller/*. The token must be a seller token
 * (audience tenant-seller) for the shop resolved from the request, so a seller of one shop
 * can never act in another. Sets req.user (token payload) and req.sellerAccount.
 * Tokens issued before the seller's last password change are refused (pv).
 */
async function authenticateSeller(req, res, next) {
  try {
    const token = bearer(req);
    if (!token) return deny(res, 401, "Access denied. No token provided.");

    const decoded = verifyToken(token, AUDIENCES.SELLER);
    if (decoded.typ !== "seller" || !decoded.seller_id || !decoded.tenant_id) {
      return deny(res, 401, "Invalid token payload.");
    }
    if (decoded.tenant_id !== req.tenantId) return deny(res, 401, "Invalid token for this shop. Please login again.");

    const { Seller } = require("../database/index");
    const seller = await Seller.scope("withPassword").findByPk(decoded.seller_id);
    const { passwordVersion } = require("../modules/sellers/seller-auth.service");
    if (!seller || decoded.pv !== passwordVersion(seller.password_hash)) {
      return deny(res, 401, "Session expired. Please login again.");
    }
    delete seller.dataValues.password_hash;

    req.user = decoded;
    req.sellerAccount = seller;
    next();
  } catch (err) {
    if (err.name === "TokenExpiredError") return deny(res, 401, "Session expired. Please login again.");
    if (err.name === "JsonWebTokenError") return deny(res, 401, "Invalid token. Please login again.");
    next(err);
  }
}

/**
 * For /seller/* routes (after authenticateSeller): the seller must still be approved —
 * suspending a seller cuts off an existing session too.
 * Sets req.seller; every seller query must filter by req.seller.id.
 */
function requireApprovedSeller(req, res, next) {
  const seller = req.sellerAccount;
  if (!seller || seller.status !== "approved") return deny(res, 403, "Your seller account is not active.");
  req.seller = seller;
  next();
}

module.exports = { authenticateSeller, requireApprovedSeller };
