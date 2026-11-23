"use strict";

// Branch-scoped screens filter by req.storeId only when it is set, so a user with no
// branch would otherwise see every branch. Only Owner/Admin may use the all-branches view.
module.exports = function requireStore(req, res, next) {
  if (req.isFullAccess || req.storeId) return next();
  return res.status(403).json({
    success: false,
    message: "Your account is not assigned to a branch. Ask an admin to assign one.",
  });
};
