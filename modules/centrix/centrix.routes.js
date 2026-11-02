const express = require("express");
const router = express.Router();
const rateLimit = require("express-rate-limit");
const controller = require("./centrix.controller");
const { authenticate } = require("../../middleware/auth");
const { authorize } = require("../../middleware/rbac");

// Staff with the centrix permission only (customer/seller tokens have no role permissions)
router.use(authenticate);

// Messages cost money: cap how many one user can send
const sendLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 30,
  keyGenerator: (req) => `centrix:${req.user.id}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Message limit reached. Please try again later." },
});

router.post("/send-message", authorize("centrix", "create"), sendLimiter, controller.sendMessage);
router.post("/send-invoice", authorize("centrix", "create"), sendLimiter, controller.sendInvoice);
router.post("/send-bulk", authorize("centrix", "create"), sendLimiter, controller.sendBulkMessage);
router.get("/token-status", authorize("centrix", "read"), controller.getTokenStatus);

module.exports = router;
