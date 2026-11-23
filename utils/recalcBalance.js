"use strict";

/**
 * Balance Recalculation Utility
 *
 * Rebuilds customers.balance / vendors.balance from the opening balance plus the
 * account_ledger rows, using the same sign convention the services use when they
 * keep the running balance: a positive balance is what the customer owes us, or
 * what we owe the vendor.
 *
 * Usage:
 *   const { recalcCustomerBalance, recalcVendorBalance } = require("../utils/recalcBalance");
 *   await recalcCustomerBalance(customer_id, store_id);   // store_id only checks ownership
 *   await recalcVendorBalance(vendor_id, store_id);
 */

const { AccountLedger, Customer, Vendor } = require("../database/index");
const { fn, col } = require("sequelize");
const AppError = require("./AppError");

const round2 = (n) => Math.round(n * 100) / 100;

// The ledger rows of the party across every branch (the tenant scope hook keeps it inside the tenant)
async function ledgerTotals(party_type, party_id) {
  const result = await AccountLedger.findOne({
    where: { party_type, party_id },
    attributes: [
      [fn("COALESCE", fn("SUM", col("debit")), 0), "total_debit"],
      [fn("COALESCE", fn("SUM", col("credit")), 0), "total_credit"],
    ],
    raw: true,
  });
  return {
    debit: parseFloat(result?.total_debit || 0),
    credit: parseFloat(result?.total_credit || 0),
  };
}

/** Customer (asset): debit = owes us more, credit = owes us less. */
const recalcCustomerBalance = async (customer_id, store_id) => {
  const where = { id: customer_id, ...(store_id ? { store_id } : {}) };
  const customer = await Customer.findOne({ where, attributes: ["id", "opening_balance"] });
  if (!customer) throw new AppError("Customer not found", 404);

  const { debit, credit } = await ledgerTotals("customer", customer.id);
  const balance = round2(parseFloat(customer.opening_balance || 0) + debit - credit);

  await Customer.update({ balance }, { where: { id: customer.id } });
  return balance;
};

/** Vendor (liability): credit = we owe more, debit = we owe less. */
const recalcVendorBalance = async (vendor_id, store_id) => {
  const where = { id: vendor_id, ...(store_id ? { store_id } : {}) };
  const vendor = await Vendor.findOne({ where, attributes: ["id", "opening_balance"] });
  if (!vendor) throw new AppError("Vendor not found", 404);

  const { debit, credit } = await ledgerTotals("supplier", vendor.id);
  const balance = round2(parseFloat(vendor.opening_balance || 0) + credit - debit);

  await Vendor.update({ balance }, { where: { id: vendor.id } });
  return balance;
};

module.exports = { recalcCustomerBalance, recalcVendorBalance };
