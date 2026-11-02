"use strict";

const { Seller } = require("../database/index");

/**
 * For /seller/* routes (after authenticate): the token must be a seller token and the
 * seller must still be approved — suspending a seller cuts off an existing session too.
 * Sets req.seller; every seller query must filter by req.seller.id.
 */
async function requireApprovedSeller(req, res, next) {
  try {
    if ((req.user?.role || "").toLowerCase() !== "seller" || !req.user.seller_id) {
      return res.status(403).json({ success: false, message: "Seller account required." });
    }
    const seller = await Seller.findByPk(req.user.seller_id);
    if (!seller || seller.status !== "approved") {
      return res.status(403).json({ success: false, message: "Your seller account is not active." });
    }
    req.seller = seller;
    next();
  } catch (err) {
    next(err);
  }
}

module.exports = { requireApprovedSeller };
