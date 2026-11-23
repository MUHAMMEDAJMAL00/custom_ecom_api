"use strict";

const bcrypt = require("bcrypt");
const crypto = require("crypto");
const lockout = require("../shared/loginLockout");
const { Seller, Store } = require("../../database/index");
const env = require("../../config/env");
const { AUDIENCES } = require("../../config/constants");
const { signToken } = require("../../utils/tokens");
const { currentTenantId, currentShopName } = require("../../utils/tenantContext");
const AppError = require("../../utils/AppError");
const messaging = require("../../services/messaging.service");

const SELLER_TOKEN_TTL = "12h";

/**
 * Password version for seller tokens: a short fingerprint of the password hash.
 * Changing the password (or an admin reset) changes it, so every older seller session stops working.
 */
const passwordVersion = (passwordHash) =>
  crypto.createHash("sha256").update(String(passwordHash || "")).digest("hex").slice(0, 16);

// Seller tokens carry the shop (tenant_id) and their own audience, so they never work on
// staff or customer routes, nor in another shop.
const sellerToken = (seller) => signToken(
  {
    id: seller.id,
    seller_id: seller.id,
    tenant_id: seller.tenant_id || currentTenantId(),
    role: "seller",
    typ: "seller",
    pv: passwordVersion(seller.password_hash),
    name: seller.business_name,
    email: seller.email,
  },
  AUDIENCES.SELLER,
  SELLER_TOKEN_TTL,
);

const publicProfile = (seller) => {
  const data = seller.get ? seller.get({ plain: true }) : { ...seller };
  delete data.password_hash;
  delete data.failed_logins;
  delete data.locked_until;
  return data;
};

/** Self-registration. New sellers start as "pending" and cannot sign in until approved. */
async function signup(data) {
  if (await Seller.findOne({ where: { email: data.email }, paranoid: false, attributes: ["id"] })) {
    throw new AppError("A seller account with this email already exists", 409);
  }
  const store = await Store.findOne({ where: { is_active: 1 }, order: [["id", "ASC"]], attributes: ["id"] });
  const { password, confirm_password, ...profile } = data;
  const seller = await Seller.create({
    ...profile,
    store_id: store ? store.id : null,
    password_hash: await bcrypt.hash(password, env.bcrypt.saltRounds),
    status: "pending",
  });
  return publicProfile(seller);
}

async function login({ email, password }) {
  const seller = await Seller.scope("withPassword").findOne({ where: { email } });
  if (seller) {
    try { lockout.assertNotLocked(seller); } catch (e) { throw new AppError(e.message, 429); }
  }
  const valid = seller && (await bcrypt.compare(password, seller.password_hash));
  if (!valid) {
    await lockout.recordFailure(seller);
    throw new AppError("Invalid email or password", 401);
  }
  await lockout.recordSuccess(seller);

  if (seller.status === "pending") throw new AppError("Your seller account is awaiting admin approval.", 403);
  if (seller.status === "rejected") {
    throw new AppError(`Your seller application was not approved${seller.rejection_reason ? `: ${seller.rejection_reason}` : "."}`, 403);
  }
  if (seller.status === "suspended") {
    throw new AppError(`Your seller account is suspended${seller.rejection_reason ? `: ${seller.rejection_reason}` : "."} Contact support.`, 403);
  }

  await seller.update({ last_login: new Date() });
  return { token: sellerToken(seller), seller: publicProfile(seller) };
}

const PAYOUT_FIELDS = ["bank_account_name", "bank_account_number", "bank_ifsc", "upi_id"];

async function updateProfile(sellerId, data) {
  const { current_password, ...changes } = data;
  const seller = await Seller.scope("withPassword").findByPk(sellerId);
  if (!seller) throw new AppError("Seller not found", 404);

  // Changing where payouts go needs the password, so a stolen session cannot redirect money
  const payoutChanged = PAYOUT_FIELDS.some((f) => f in changes && (changes[f] || null) !== (seller[f] || null));
  if (payoutChanged) {
    if (!current_password || !(await bcrypt.compare(current_password, seller.password_hash))) {
      throw new AppError("Enter your current password to change bank or UPI details", 403);
    }
  }
  // First-time payout details apply directly; later changes wait for admin approval, so a
  // stolen session cannot redirect money. Payouts keep using the approved details.
  const hadPayoutDetails = PAYOUT_FIELDS.some((f) => seller[f]);
  if (payoutChanged && hadPayoutDetails) {
    const pending = Object.fromEntries(PAYOUT_FIELDS.map((f) => [f, f in changes ? changes[f] || null : seller[f] || null]));
    changes.pending_payout_details = JSON.stringify(pending);
    changes.payout_details_requested_at = new Date();
  }
  if (hadPayoutDetails) for (const f of PAYOUT_FIELDS) delete changes[f];
  await seller.update(changes);
  if (payoutChanged) {
    const shop = currentShopName();
    console.warn(`[sellers] payout details ${hadPayoutDetails ? "change requested" : "set"} for seller ${seller.id} (${seller.email})`);
    messaging.send("email", { name: seller.owner_name, email: seller.email }, {
      subject: hadPayoutDetails ? `Your ${shop} payout details change is awaiting approval` : `Your ${shop} payout details were saved`,
      text: `Hi ${seller.owner_name || seller.business_name},

${hadPayoutDetails
    ? `A change to the bank/UPI details for your ${shop} seller account was requested. Payouts keep going to your current details until ${shop} approves the change.`
    : `Bank/UPI details were added to your ${shop} seller account.`} If this wasn't you, contact ${shop} support immediately.`,
    }).catch(() => {});
  }
  return publicProfile(seller);
}

async function changePassword(sellerId, { current_password, new_password }) {
  const seller = await Seller.scope("withPassword").findByPk(sellerId);
  if (!seller || !(await bcrypt.compare(current_password, seller.password_hash))) {
    throw new AppError("Current password is incorrect", 400);
  }
  await seller.update({ password_hash: await bcrypt.hash(new_password, env.bcrypt.saltRounds) });
  // Other devices are signed out; this one gets a fresh token
  return { message: "Password updated", token: sellerToken(seller) };
}

module.exports = { signup, login, updateProfile, changePassword, publicProfile, passwordVersion };
