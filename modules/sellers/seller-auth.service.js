"use strict";
const { currentShopName } = require("../../utils/tenantContext");

const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const { Seller, Store } = require("../../database/index");
const env = require("../../config/env");
const AppError = require("../../utils/AppError");
const messaging = require("../../services/messaging.service");

const SELLER_TOKEN_TTL = "12h";

const publicProfile = (seller) => {
  const data = seller.get ? seller.get({ plain: true }) : { ...seller };
  delete data.password_hash;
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
  const valid = seller && (await bcrypt.compare(password, seller.password_hash));
  if (!valid) throw new AppError("Invalid email or password", 401);

  if (seller.status === "pending") throw new AppError("Your seller account is awaiting admin approval.", 403);
  if (seller.status === "rejected") {
    throw new AppError(`Your seller application was not approved${seller.rejection_reason ? `: ${seller.rejection_reason}` : "."}`, 403);
  }
  if (seller.status === "suspended") {
    throw new AppError(`Your seller account is suspended${seller.rejection_reason ? `: ${seller.rejection_reason}` : "."} Contact support.`, 403);
  }

  await seller.update({ last_login: new Date() });
  const token = jwt.sign(
    { id: seller.id, seller_id: seller.id, role: "seller", name: seller.business_name, email: seller.email },
    env.jwt.secret,
    { expiresIn: SELLER_TOKEN_TTL },
  );
  return { token, seller: publicProfile(seller) };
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
  await seller.update(changes);
  if (payoutChanged) {
    console.warn(`[sellers] payout details changed for seller ${seller.id} (${seller.email})`);
    messaging.send("email", { name: seller.owner_name, email: seller.email }, {
      subject: `Your ${currentShopName()} payout details were changed`,
      text: `Hi ${seller.owner_name || seller.business_name},

The bank/UPI details for your ${currentShopName()} seller account were just changed. If this wasn't you, contact ${currentShopName()} support immediately.`,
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
  return { message: "Password updated" };
}

module.exports = { signup, login, updateProfile, changePassword, publicProfile };
