"use strict";

const { enabledModules } = require("../modules/platform/modules/entitlements.service");
const { BY_KEY } = require("../modules/platform/modules/catalogue");

/**
 * Entitlement check: the route only answers when the tenant has the module enabled.
 * Runs before authorize(), and no role bypasses it — not even the shop owner.
 * Mount it on the router: router.use("/reviews", authenticate, requireModule("reviews"), reviewRoutes)
 */
function requireModule(moduleKey) {
  // One key, or an array meaning "any of these" (e.g. units lookups serve Products and Units)
  const wanted = Array.isArray(moduleKey) ? moduleKey : [moduleKey];
  for (const key of wanted) if (!BY_KEY.has(key)) throw new Error(`requireModule: unknown module "${key}"`);
  return async function (req, res, next) {
    try {
      const keys = await enabledModules(req.tenantId);
      if (!wanted.some((key) => keys.has(key))) {
        return res.status(403).json({
          success: false,
          code: "module_disabled",
          message: `${BY_KEY.get(wanted[0]).label} is not enabled for this shop.`,
        });
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

module.exports = requireModule;
