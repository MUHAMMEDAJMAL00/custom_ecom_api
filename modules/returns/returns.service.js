"use strict";
const { currentShopName } = require("../../utils/tenantContext");

const {
  Return,
  ReturnItem,
  Sale,
  SaleItem,
  ProductVariant,
  Customer,
  Store,
  User,
  ProductInventory,
  ProductBatch,
  StockMovement,
  LoyaltyTransaction,
  CashRegister,
  CashMovement,
  OfferAuditLog,
  CreditNote,
  CreditNoteLine,
  SellerPayout,
  SellerClawback,
  sequelize,
} = require("../../database/index");
const AppError = require("../../utils/AppError");
const auditLog = require("../auditLog/auditLog.service");
const ledger  = require("../accountLedger/accountLedger.service");
const fLedger = require("../shared/financialLedger.service");
const { decrementUsage } = require("../discounts/discount.service");
const { pageParams } = require("../../utils/paginate");
const { Op } = require("sequelize");

const round2 = (n) => Math.round((parseFloat(n) || 0) * 100) / 100;

// Goods can only come back once they reached the customer
const RETURNABLE_SALE_STATUSES = ["completed", "delivered", "partial_return"];

// Refund methods that hand money back (capped at what the customer actually paid)
const MONEY_REFUND_METHODS = ["cash", "bank", "card", "upi", "loyalty_points"];

// Share of each line's price the customer really paid: order-level coupons and discounts
// (and the tax they lowered) are spread over the lines by value. Shipping is not refunded.
const paidShare = (sale, lineTotals) => {
  const linesTotal = lineTotals.reduce((s, v) => s + (parseFloat(v) || 0), 0);
  if (linesTotal <= 0) return 1;
  const goods = parseFloat(sale.total_amount || 0) - parseFloat(sale.shipping_charge || 0);
  return Math.min(1, Math.max(0, goods / linesTotal));
};

// ─── Generate Return Number ───────────────────────────────────────────────────
const generateReturnNumber = async (store_id, t = null) => {
  const today = new Date();
  const prefix = `RET-${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, "0")}${String(today.getDate()).padStart(2, "0")}`;
  const last = await Return.findOne({
    where: { store_id, return_number: { [Op.like]: `${prefix}-%` } },
    order: [["id", "DESC"]],
    attributes: ["return_number"],
    ...(t ? { lock: t.LOCK.UPDATE, transaction: t } : {}),
  });
  if (!last) return `${prefix}-0001`;
  const seq = parseInt(last.return_number.split("-").pop()) || 0;
  return `${prefix}-${String(seq + 1).padStart(4, "0")}`;
};

// ─── Get All Returns ──────────────────────────────────────────────────────────
const getAllReturns = async ({ store_id, page = 1, limit = 20, search, refund_method, status } = {}) => {
  const paging = pageParams({ page, limit });
  // Super admins without a store scope see every store
  const where = store_id ? { store_id } : {};
  if (refund_method) where.refund_method = refund_method;
  if (status) where.status = status;
  if (search) {
    where[Op.or] = [
      { return_number: { [Op.like]: `%${search}%` } },
      { "$Sale.invoice_number$": { [Op.like]: `%${search}%` } },
    ];
  }
  const { count, rows } = await Return.findAndCountAll({
    where,
    include: [
      { model: Sale, attributes: ["id", "invoice_number"], required: false },
      { model: Customer, attributes: ["id", "name", "phone"], required: false },
      { model: User, attributes: ["id", "name"], required: false },
      { model: Store, attributes: ["id", "name", "code"], required: false },
      { model: ReturnItem, as: "items", attributes: ["id", "product_name", "quantity", "total_amount"], required: false },
    ],
    order: [["created_at", "DESC"]],
    limit: paging.limit,
    offset: paging.offset,
    distinct: true,
    subQuery: false,
  });
  return {
    total: count,
    page: paging.page,
    limit: paging.limit,
    total_pages: Math.ceil(count / paging.limit),
    data: rows,
  };
};

// ─── Get Return By ID ─────────────────────────────────────────────────────────
const getReturnById = async (id, t = null, storeId = null) => {
  const where = { id };
  if (storeId != null) where.store_id = parseInt(storeId, 10);
  const ret = await Return.findOne({
    where,
    include: [
      { model: Sale, attributes: ["id", "invoice_number"], required: false },
      { model: Customer, attributes: ["id", "name", "phone"], required: false },
      { model: User, attributes: ["id", "name"], required: false },
      { model: Store, attributes: ["id", "name", "code"], required: false },
      { model: ReturnItem, as: "items", required: false, include: [{ model: ProductVariant, attributes: ["id", "variant_name"], required: false }] },
    ],
    transaction: t || undefined,
  });
  if (!ret) throw new AppError("Return not found", 404);
  return ret;
};

// ─── Create Return ────────────────────────────────────────────────────────────
const createReturn = async (data, user_id) => {
  const { sale_id, store_id: scopeStoreId, items, return_reason, refund_method, notes, restocking_fee, request_id = null } = data;

  // One line per sale item. Duplicate ids in the same request must be added together
  // before the quantity check, otherwise each row can pass on its own and over-refund
  // the customer (and over-clawback the seller).
  const itemsBySaleItem = new Map();
  for (const item of items) {
    const key = String(item.sale_item_id);
    const current = itemsBySaleItem.get(key);
    if (current) {
      current.quantity = parseFloat(current.quantity) + parseFloat(item.quantity);
      current.restock = current.restock || item.restock;
    } else {
      itemsBySaleItem.set(key, { ...item, quantity: parseFloat(item.quantity) });
    }
  }
  const returnInput = [...itemsBySaleItem.values()];

  // The sale decides the store and customer; store-scoped staff only see their store
  const saleWhere = { id: sale_id };
  if (scopeStoreId != null) saleWhere.store_id = scopeStoreId;
  const sale = await Sale.findOne({
    where: saleWhere,
    attributes: ["id", "customer_id", "status", "store_id", "invoice_number",
      "total_amount", "shipping_charge", "paid_amount", "tax_amount"],
  });
  if (!sale) throw new AppError("Sale not found", 404);
  const store_id = sale.store_id;
  if (!RETURNABLE_SALE_STATUSES.includes(sale.status))
    throw new AppError(`Cannot return a ${sale.status} sale — goods can be returned once delivered`, 400);

  const paidRatio = paidShare(sale, (await SaleItem.findAll({
    where: { sale_id: sale.id }, attributes: ["total_price"], raw: true,
  })).map((r) => r.total_price));

  // Validate store
  const store = await Store.findByPk(store_id, { attributes: ["id"] });
  if (!store) throw new AppError("Store not found", 404);

  // Refunds always go to the sale's own customer
  const resolved_customer_id = sale.customer_id || null;

  const newRet = await sequelize.transaction(async (t) => {
    // Completing a customer's request: it becomes this return (same number), and its
    // requested lines are replaced by the lines actually processed below.
    let request = null;
    if (request_id) {
      request = await Return.findOne({ where: { id: request_id, sale_id }, lock: t.LOCK.UPDATE, transaction: t });
      if (!request) throw new AppError("Return request not found", 404);
      if (request.status !== "pending") throw new AppError(`This request is already ${request.status}`, 409);
      await ReturnItem.destroy({ where: { return_id: request.id }, transaction: t });
    }
    let total_amount = 0;
    let ownRestockedCost = 0;   // own goods back on the shelf, taken out of cost of goods sold
    let sellerEarningBack = 0;  // seller share reversed out of Seller Payable and COGS
    const returnItems = [];
    const pendingMovements = [];
    const clawbacks = [];    // seller earnings already paid out, to take off their next payout

    for (const item of returnInput) {
      // Validate sale item belongs to this sale. The row lock serialises concurrent
      // returns of the same line so they cannot exceed the sold quantity together.
      const saleItem = await SaleItem.findOne({
        where: { id: item.sale_item_id, sale_id },
        attributes: ["id", "quantity", "total_price", "unit_price", "variant_id", "product_id", "product_name",
          "seller_id", "payout_id", "commission_amount", "seller_earning", "purchase_price"],
        transaction: t,
        lock: t.LOCK.UPDATE,
      });
      if (!saleItem)
        throw new AppError(
          `Sale item ID ${item.sale_item_id} not found in this sale`,
          404,
        );

      // Check return quantity doesn't exceed sold quantity (cumulative). Customer return
      // requests (pending) and rejected ones have not given anything back yet.
      const alreadyReturned = await ReturnItem.sum("quantity", {
        where: { sale_item_id: item.sale_item_id },
        include: [{ model: Return, attributes: [], where: { status: ["completed", "approved"] } }],
        transaction: t,
      });
      const remaining = parseFloat(saleItem.quantity) - parseFloat(alreadyReturned || 0);
      if (parseFloat(item.quantity) > remaining) {
        throw new AppError(
          `Return quantity exceeds sold quantity for item ${saleItem.product_name}. Already returned: ${alreadyReturned || 0}, remaining: ${remaining}`,
          400,
        );
      }

      const item_total = round2(
        parseFloat(saleItem.total_price) * parseFloat(item.quantity) / parseFloat(saleItem.quantity) * paidRatio,
      );
      // Restock and refund the product that was actually sold, never a client-supplied one
      const productId = saleItem.product_id;

      // Marketplace line: the seller is not paid (and no commission is due) for goods
      // that came back. Lines already in a paid payout become a clawback, taken off the
      // seller's next payout.
      if (saleItem.seller_id) {
        const share = Math.min(parseFloat(item.quantity) / Math.max(remaining, 0.001), 1);
        const earningBefore = parseFloat(saleItem.seller_earning || 0);
        if (saleItem.payout_id && (await SellerPayout.count({ where: { id: saleItem.payout_id, status: "paid" }, transaction: t }))) {
          // The earning of a paid line is not reduced, so the clawback is based on the
          // original sold quantity and capped by the earning not yet clawed back.
          const shareOfSold = Math.min(parseFloat(item.quantity) / Math.max(parseFloat(saleItem.quantity), 0.001), 1);
          const alreadyClawed = parseFloat(await SellerClawback.sum("amount", { where: { sale_item_id: saleItem.id }, transaction: t }) || 0);
          const round2 = (n) => Math.round(n * 100) / 100;
          const claw = Math.max(0, Math.min(
            round2(earningBefore * shareOfSold),
            round2(earningBefore - alreadyClawed),
          ));
          sellerEarningBack += round2(earningBefore * shareOfSold);
          if (claw > 0) clawbacks.push({ seller_id: saleItem.seller_id, sale_item_id: saleItem.id, amount: claw });
        } else {
          sellerEarningBack += Math.round(earningBefore * share * 100) / 100;
          await saleItem.update({
            seller_earning: Math.round(parseFloat(saleItem.seller_earning) * (1 - share) * 100) / 100,
            commission_amount: Math.round(parseFloat(saleItem.commission_amount) * (1 - share) * 100) / 100,
          }, { transaction: t });
        }
      }
      total_amount += item_total;

      // Restock inventory if restock = 1
      const shouldRestock = parseInt(item.restock, 10) !== 0;
      if (shouldRestock) {
        const variantId = saleItem.variant_id || null;
        let inventory = await ProductInventory.findOne({
          where: { product_id: productId, variant_id: variantId, store_id },
          transaction: t,
          lock: t.LOCK.UPDATE,
        });
        if (!inventory) {
          inventory = await ProductInventory.create(
            { product_id: productId, variant_id: variantId, store_id, quantity: 0, reserved_quantity: 0 },
            { transaction: t },
          );
        }

        const qty_before = parseFloat(inventory.quantity);
        const qty_after = qty_before + parseFloat(item.quantity);
        if (!saleItem.seller_id) {
          ownRestockedCost += parseFloat(saleItem.purchase_price || 0) * parseFloat(item.quantity);
        }

        await inventory.update({ quantity: qty_after }, { transaction: t });

        // Restore batches — add returned qty back to existing batches
        let rem = parseFloat(item.quantity);
        const restoreBatches = await ProductBatch.findAll({
          where: { product_id: productId, variant_id: variantId, store_id, is_active: 1 },
          order: [["expiry_date", "DESC"], ["id", "DESC"]],
          transaction: t,
          lock: t.LOCK.UPDATE,
        });
        for (const b of restoreBatches) {
          if (rem <= 0) break;
          await b.update({ current_quantity: parseFloat(b.current_quantity) + rem }, { transaction: t });
          rem = 0;
        }

        pendingMovements.push({
          product_id: productId,
          variant_id: variantId,
          store_id,
          user_id,
          movement_type: "return",
          reference_type: "return",
          quantity_before: qty_before,
          quantity_change: parseFloat(item.quantity),
          quantity_after: qty_after,
          notes: `Return from sale #${sale_id}`,
        });
      }

      returnItems.push({
        sale_item_id: saleItem.id,
        product_id: productId,
        variant_id: saleItem.variant_id || null,
        product_name: saleItem.product_name,
        quantity: item.quantity,
        unit_price: saleItem.unit_price,
        total_amount: item_total,
        restock: shouldRestock ? 1 : 0,
      });
    }

    const return_number = request ? request.return_number : await generateReturnNumber(store_id, t);

    total_amount = round2(total_amount);
    const final_refund = round2(Math.max(0, total_amount - parseFloat(restocking_fee || 0)));

    // Money can only go back up to what the customer paid, less earlier money refunds.
    // Anything above that (an unpaid credit/COD sale) is settled as store credit.
    if (MONEY_REFUND_METHODS.includes(refund_method)) {
      const lockedSale = await Sale.findByPk(sale_id, { attributes: ["id", "paid_amount"], transaction: t, lock: t.LOCK.UPDATE });
      const earlier = await Return.findAll({
        where: {
          sale_id, status: { [Op.in]: ["completed", "approved"] },
          refund_method: { [Op.in]: MONEY_REFUND_METHODS },
          ...(request ? { id: { [Op.ne]: request.id } } : {}),
        },
        attributes: ["total_amount", "restocking_fee"],
        transaction: t,
      });
      const refunded = earlier.reduce((s, r) => s + Math.max(0, parseFloat(r.total_amount) - parseFloat(r.restocking_fee || 0)), 0);
      const available = round2(parseFloat(lockedSale.paid_amount || 0) - refunded);
      if (final_refund > available + 0.005) {
        throw new AppError(
          `Refund ₹${final_refund.toFixed(2)} is more than the customer paid (₹${Math.max(available, 0).toFixed(2)} can still be refunded). Refund the rest as store credit.`,
          400,
        );
      }
    }

    const returnFields = {
      return_number,
      sale_id,
      store_id,
      user_id,
      customer_id: resolved_customer_id,
      return_reason: return_reason || (request && request.return_reason) || null,
      total_amount,
      restocking_fee: restocking_fee || 0,
      refund_method,
      status: "completed",
      notes: notes || null,
    };
    const ret = request
      ? await request.update(returnFields, { transaction: t })
      : await Return.create(returnFields, { transaction: t });

    if (clawbacks.length) {
      await SellerClawback.bulkCreate(
        clawbacks.map((c) => ({ ...c, return_id: ret.id, store_id, notes: `Return ${return_number}` })),
        { transaction: t },
      );
    }

    // Stock movements — now that ret.id exists
    if (pendingMovements.length) {
      await StockMovement.bulkCreate(
        pendingMovements.map((m) => ({ ...m, reference_id: ret.id })),
        { transaction: t },
      );
    }

    // Create return items
    await ReturnItem.bulkCreate(
      returnItems.map((i) => ({ ...i, return_id: ret.id })),
      { transaction: t },
    );

    // Refund effects based on method
    const cid = resolved_customer_id;
    if (refund_method === "credit" && !cid) {
      throw new AppError("Customer is required for credit refunds. Please attach a customer to the sale first.", 400);
    }
    if (cid) {
      if (refund_method === "credit") {
        // balance = what the customer owes us; store credit lowers it (negative = credit)
        await Customer.decrement("balance", {
          by: final_refund,
          where: { id: cid },
          transaction: t,
        });
      } else if (refund_method === "loyalty_points") {
        const points = Math.floor(final_refund);
        if (points > 0) {
          const customer = await Customer.findByPk(cid, {
            attributes: ["loyalty_points"],
            transaction: t,
          });
          const balance_after = (parseInt(customer.loyalty_points) || 0) + points;
          await Customer.increment("loyalty_points", {
            by: points,
            where: { id: cid },
            transaction: t,
          });
          await LoyaltyTransaction.create(
            {
              customer_id: cid,
              transaction_type: "earn",
              points,
              balance_after,
              notes: `Refund for return ${return_number}`,
            },
            { transaction: t },
          );
        }
      }
    }

    // Determine if sale is fully returned — single aggregate query
    const allSaleItems = await SaleItem.findAll({
      where: { sale_id },
      attributes: ["id", "quantity"],
      transaction: t,
    });
    const saleItemIds = allSaleItems.map(si => si.id);
    const returnedQtys = await ReturnItem.findAll({
      where: { sale_item_id: saleItemIds },
      attributes: ["sale_item_id", [sequelize.fn("SUM", sequelize.col("quantity")), "total_returned"]],
      // Only completed/approved returns have actually given goods back. Pending and
      // rejected request lines must not make the sale look fully returned.
      include: [{
        model: Return,
        attributes: [],
        where: { status: { [Op.in]: ["completed", "approved"] } },
        required: true,
      }],
      group: ["sale_item_id"],
      transaction: t,
      raw: true,
    });
    const returnedMap = {};
    returnedQtys.forEach(r => { returnedMap[r.sale_item_id] = parseFloat(r.total_returned) || 0; });
    let isFullyReturned = true;
    for (const si of allSaleItems) {
      if ((returnedMap[si.id] || 0) < parseFloat(si.quantity)) {
        isFullyReturned = false;
        break;
      }
    }
    const newSaleStatus = isFullyReturned ? "returned" : "partial_return";
    const updatePayload = { status: newSaleStatus };
    if (isFullyReturned) updatePayload.payment_status = "refunded";
    await Sale.update(updatePayload, { where: { id: sale_id }, transaction: t });

    await ledger.writeEntries(
      [
        {
          store_id,
          party_type: "sales_return",
          party_id: null,
          transaction_type: "sales_return",
          reference_type: "return",
          reference_id: ret.id,
          debit: parseFloat(final_refund.toFixed(2)),
          credit: 0,
          description: `Sales return #${return_number}`,
          transaction_date: new Date(),
          created_by: user_id,
        },
        {
          store_id,
          party_type:
            refund_method === "bank" ||
            refund_method === "card" ||
            refund_method === "upi"
              ? "bank"
              : refund_method === "credit"
                ? "customer"
                : "cash",
          party_id: refund_method === "credit" ? cid : null,
          transaction_type: "sales_return",
          reference_type: "return",
          reference_id: ret.id,
          debit: 0,
          credit: parseFloat(final_refund.toFixed(2)),
          description: `Refund for return #${return_number}`,
          transaction_date: new Date(),
          created_by: user_id,
        },
      ],
      t,
    );

    // JE: the GST collected on the returned goods is reversed, the rest is a sales
    // return; money/debtor is credited. Goods put back on the shelf leave cost of sales.
    const refundMappingKey = (refund_method === "credit" && cid)
      ? "default_debtor"
      : fLedger.paymentMethodToMappingKey(refund_method);
    const goodsValue = parseFloat(sale.total_amount || 0) - parseFloat(sale.shipping_charge || 0);
    const taxBack = goodsValue > 0
      ? Math.min(final_refund, round2(parseFloat(sale.tax_amount || 0) * total_amount / goodsValue))
      : 0;
    const jeLines = [
      { mappingKey: "sale_return", debit: round2(final_refund - taxBack), credit: 0 },
      { mappingKey: refundMappingKey, debit: 0, credit: final_refund },
    ];
    if (taxBack > 0) jeLines.push({ mappingKey: "sale_tax_payable", debit: taxBack, credit: 0 });
    const ownCostBack = round2(ownRestockedCost);
    const sellerCostBack = round2(sellerEarningBack);
    if (ownCostBack > 0) jeLines.push({ mappingKey: "stock_in_hand", debit: ownCostBack, credit: 0 });
    if (sellerCostBack > 0) jeLines.push({ mappingKey: "seller_payable", debit: sellerCostBack, credit: 0 });
    const costBack = round2(ownCostBack + sellerCostBack);
    if (costBack > 0) {
      jeLines.push({ mappingKey: "cost_of_goods_sold", debit: 0, credit: costBack });
    }
    if (final_refund > 0 || costBack > 0) {
      await fLedger.postNamedJE({
        store_id, reference_type: "return", reference_id: ret.id,
        date: new Date(), description: `Sales Return #${return_number}`,
        namedLines: jeLines,
        user_id,
      }, t);
    }

    // Log cash-out in register when refund goes back as cash or bank
    if (refund_method === "cash" || refund_method === "bank") {
      const register = await CashRegister.findOne({
        where: { store_id, status: "open" },
        transaction: t,
      });
      if (register) {
        const newBalance = parseFloat(register.expected_balance) - parseFloat(final_refund.toFixed(2));
        await register.update({ expected_balance: newBalance }, { transaction: t });
        await CashMovement.create({
          cash_register_id: register.id,
          store_id,
          user_id,
          movement_type: "cash_out",
          amount: parseFloat(final_refund.toFixed(2)),
          reference_type: "return",
          reference_id: ret.id,
          notes: `Refund for return ${return_number}`,
        }, { transaction: t });
      } else {
        throw new AppError("No open cash register found. Please open a register before processing cash/bank refunds.", 400);
      }
    }

    // Reverse offer usage_count for any promo applied to this sale
    const offerLogs = await OfferAuditLog.findAll({
      where: { sale_id, is_refunded: 0 },
      attributes: ["id", "offer_id"],
      transaction: t,
    });
    for (const log of offerLogs) {
      await decrementUsage(log.offer_id, t);
      await log.update({ is_refunded: 1, refund_reason: `Return ${return_number}` }, { transaction: t });
    }

    // Auto-create Credit Note when refund_method is "credit"
    if (refund_method === "credit" && cid && final_refund > 0) {
      const today = ret.created_at || new Date();
      const month = today instanceof Date ? today.toISOString().slice(0, 7).replace("-", "") : new Date().toISOString().slice(0, 7).replace("-", "");
      const prefix = `CN-${month}-`;
      const lastCN = await CreditNote.findOne({
        where: { store_id, credit_note_number: { [Op.like]: `${prefix}%` } },
        order: [["id", "DESC"]],
        attributes: ["credit_note_number"],
        transaction: t,
      });
      let seq = 1;
      if (lastCN && lastCN.credit_note_number) {
        const parts = lastCN.credit_note_number.split("-");
        seq = parseInt(parts[parts.length - 1] || 0, 10) + 1;
      }
      const cnNumber = `${prefix}${String(seq).padStart(4, "0")}`;

      const creditNote = await CreditNote.create({
        store_id,
        credit_note_number: cnNumber,
        date: today,
        customer_id: cid,
        reference_invoice: sale ? sale.invoice_number || sale.id : null,
        payment_status: "Outstanding",
        currency: "INR",
        notes: `Sales return #${return_number}`,
        subtotal: final_refund,
        created_by: user_id,
      }, { transaction: t });

      await CreditNoteLine.bulkCreate(
        returnItems.map((ri) => ({
          credit_note_id: creditNote.id,
          description: ri.product_name || `Product #${ri.product_id}`,
          qty: parseFloat(ri.quantity) || 1,
          rate: parseFloat(ri.total_amount) / (parseFloat(ri.quantity) || 1),
          amount: parseFloat(ri.total_amount) || 0,
        })),
        { transaction: t },
      );
    }

    return { id: ret.id, return_number: ret.return_number, total_amount: ret.total_amount, items_count: returnItems.length };
  });

  // Audit log outside transaction — follows the same pattern as createSale()
  await auditLog.log({
    store_id,
    user_id,
    module: "returns",
    action: "create",
    reference_type: "return",
    reference_id: newRet.id,
    new_values: {
      return_number: newRet.return_number,
      total_amount: newRet.total_amount,
      refund_method,
      items_count: newRet.items_count,
    },
  });

  return getReturnById(newRet.id);
};

// ─── Customer return request (storefront) ─────────────────────────────────────
// Records what the customer wants to send back and what it is worth. Stock and money
// only move when staff process the return against the sale.
const RETURNABLE_ONLINE_STATUSES = ["delivered", "completed", "partial_return"];

const requestCustomerReturn = async ({ customer_id, sale_id, items, notes, user_id }) => {
  return sequelize.transaction(async (t) => {
    const sale = await Sale.findOne({
      where: { id: sale_id, customer_id, source: "online" },
      include: [{ model: SaleItem, as: "items" }],
      transaction: t,
      lock: t.LOCK.UPDATE,
    });
    if (!sale) throw new AppError("Order not found", 404);
    if (!RETURNABLE_ONLINE_STATUSES.includes(sale.status)) {
      throw new AppError("Returns can be requested once your order has been delivered", 400);
    }

    // Resolve and merge duplicate request lines first: each sale item may appear once,
    // so the remaining-quantity check sees the customer's full requested amount.
    const wanted = new Map();
    for (const item of items) {
      const saleItem = sale.items.find((si) => (item.sale_item_id
        ? si.id === item.sale_item_id
        : si.product_id === item.product_id && (si.variant_id || null) === (item.variant_id || null)));
      if (!saleItem) throw new AppError("That item is not part of this order", 400);
      const current = wanted.get(saleItem.id);
      wanted.set(saleItem.id, {
        saleItem,
        quantity: parseFloat(current ? current.quantity : 0) + parseFloat(item.quantity),
      });
    }

    const lines = [];
    let total_amount = 0;
    const paidRatio = paidShare(sale, sale.items.map((si) => si.total_price));
    for (const { saleItem, quantity } of wanted.values()) {
      const requested = await ReturnItem.sum("quantity", {
        where: { sale_item_id: saleItem.id },
        include: [{ model: Return, attributes: [], where: { status: { [Op.ne]: "rejected" } } }],
        transaction: t,
      });
      const remaining = parseFloat(saleItem.quantity) - parseFloat(requested || 0);
      if (quantity > remaining + 0.0001) {
        throw new AppError(`You can return at most ${Math.max(remaining, 0)} of ${saleItem.product_name}`, 400);
      }
      const value = parseFloat(saleItem.total_price) * quantity / parseFloat(saleItem.quantity) * paidRatio;
      total_amount += value;
      lines.push({
        sale_item_id: saleItem.id,
        product_id: saleItem.product_id,
        variant_id: saleItem.variant_id || null,
        product_name: saleItem.product_name,
        quantity,
        unit_price: saleItem.unit_price,
        total_amount: Math.round(value * 100) / 100,
        restock: 1,
      });
    }

    const ret = await Return.create({
      return_number: await generateReturnNumber(sale.store_id, t),
      sale_id: sale.id,
      store_id: sale.store_id,
      user_id,
      customer_id,
      return_reason: notes || null,
      total_amount: Math.round(total_amount * 100) / 100,
      refund_method: sale.payment_status === "paid" ? "original" : "credit",
      status: "pending",
      notes: "Requested by customer on the website",
    }, { transaction: t });
    await ReturnItem.bulkCreate(lines.map((l) => ({ ...l, return_id: ret.id })), { transaction: t });
    return { id: ret.id, return_number: ret.return_number, status: ret.status, total_amount: ret.total_amount };
  });
};

// ─── Customer return requests: approve / reject (admin) ────────────────────────
// Refund methods for an online order:
//   original → back to the customer's Razorpay payment (prepaid orders)
//   credit   → store credit (credit note on the customer)
//   bank/upi/cash → paid by staff outside the system (bank/cash need an open register)
const APPROVE_METHODS = ["original", "credit", "bank", "upi", "cash"];

const notifyCustomer = (customer, subject, text) => {
  if (!customer || !customer.email) return;
  const messaging = require("../../services/messaging.service");
  messaging.emailConfigured()
    .then((configured) => {
      if (!configured) return;
      return messaging.send("email", { name: customer.name, email: customer.email }, { subject, text });
    })
    .catch(() => {});
};

/**
 * Approves a pending customer request: restocks (unless told not to), records the
 * refund and, for "original", refunds the Razorpay payment.
 * Returns { return, refund } where refund says what happened to the money.
 */
const approveCustomerReturn = async (id, { refund_method, restocking_fee = 0, restock = true, notes }, user_id, scopeStoreId = null) => {
  if (!APPROVE_METHODS.includes(refund_method)) throw new AppError("Choose how to refund the customer", 400);
  const request = await getReturnById(id, null, scopeStoreId);
  if (request.status !== "pending") throw new AppError(`This request is already ${request.status}`, 409);

  const sale = await Sale.findByPk(request.sale_id, {
    include: [{ model: require("../../database/index").SalePayment, as: "payments" }],
  });
  if (!sale) throw new AppError("Order not found", 404);

  let rzpPayment = null;
  if (refund_method === "original") {
    if (sale.payment_status !== "paid" && sale.payment_status !== "partial") {
      throw new AppError("This order was not paid online. Refund it by bank/UPI or store credit.", 400);
    }
    const { RazorpayOrder } = require("../../database/index");
    const paid = (sale.payments || []).find((p) => p.reference_number && parseFloat(p.amount) > 0);
    rzpPayment = paid
      ? await RazorpayOrder.findOne({ where: { razorpay_payment_id: paid.reference_number } })
      : null;
  }

  const items = (request.items || []).map((i) => ({
    sale_item_id: i.sale_item_id,
    quantity: parseFloat(i.quantity),
    restock: restock ? 1 : 0,
  }));
  if (!items.length) throw new AppError("This request has no items", 400);

  const done = await createReturn({
    request_id: request.id,
    sale_id: request.sale_id,
    store_id: scopeStoreId,
    items,
    // Money returned to the online payment is booked like a bank refund
    refund_method: refund_method === "original" ? "upi" : refund_method,
    restocking_fee,
    notes: [notes, request.notes].filter(Boolean).join(" · ") || null,
  }, user_id);

  const amount = Math.max(0, parseFloat(done.total_amount) - parseFloat(done.restocking_fee || 0));
  let refund = { method: refund_method, amount, status: "recorded" };

  if (refund_method === "original") {
    if (!rzpPayment || rzpPayment.is_mock) {
      refund = { ...refund, status: "manual", message: "No Razorpay payment on record (older or test order). Refund the customer manually." };
    } else if (amount > 0) {
      try {
        const razorpay = require("../storefront/razorpay.service");
        const r = await razorpay.refundPayment(rzpPayment.razorpay_payment_id, Math.round(amount * 100));
        refund = { ...refund, status: "refunded", reference: r.id };
        await Return.update(
          { notes: [done.notes, `Razorpay refund ${r.id}`].filter(Boolean).join(" · ") },
          { where: { id: done.id } },
        );
      } catch (err) {
        refund = { ...refund, status: "failed", message: `${err.message}. The return is saved; refund the customer manually.` };
      }
    }
  }

  const customer = request.customer_id ? await Customer.findByPk(request.customer_id, { attributes: ["name", "email"] }) : null;
  notifyCustomer(customer, `Your ${currentShopName()} return ${done.return_number} is approved`, [
    `Hi ${customer?.name || "there"},`,
    "",
    `Your return ${done.return_number} for order ${sale.invoice_number} has been approved.`,
    refund_method === "credit"
      ? `₹${amount.toFixed(2)} has been added to your ${currentShopName()} store credit.`
      : `A refund of ₹${amount.toFixed(2)} is on its way to you${refund_method === "original" ? " on your original payment method (usually 5–7 working days)" : ""}.`,
    "",
    `— Team ${currentShopName()}`,
  ].join("\n"));

  await auditLog.log({
    store_id: done.store_id, user_id, module: "returns", action: "approve",
    reference_type: "return", reference_id: done.id,
    new_values: { refund_method, amount, refund_status: refund.status },
  });

  return { return: done, refund };
};

const rejectCustomerReturn = async (id, reason, user_id, scopeStoreId = null) => {
  const request = await getReturnById(id, null, scopeStoreId);
  if (request.status !== "pending") throw new AppError(`This request is already ${request.status}`, 409);
  await request.update({
    status: "rejected",
    notes: [request.notes, `Rejected: ${reason}`].filter(Boolean).join(" · "),
  });

  const customer = request.customer_id ? await Customer.findByPk(request.customer_id, { attributes: ["name", "email"] }) : null;
  notifyCustomer(customer, `Update on your ${currentShopName()} return ${request.return_number}`, [
    `Hi ${customer?.name || "there"},`,
    "",
    `We couldn't accept your return ${request.return_number}.`,
    `Reason: ${reason}`,
    "",
    "Reply to this email if you have questions.",
    "",
    `— Team ${currentShopName()}`,
  ].join("\n"));

  await auditLog.log({
    store_id: request.store_id, user_id, module: "returns", action: "reject",
    reference_type: "return", reference_id: request.id, new_values: { reason },
  });
  return getReturnById(id);
};

const VALID_RETURN_STATUSES = ["pending", "approved", "completed", "rejected"];

// Money, stock and seller earnings move when a return is completed, and are not
// reversible here. Only a pending request may be rejected through this endpoint;
// completed and approved returns are final (use the approve/reject workflow instead).
const RETURN_STATUS_TRANSITIONS = { pending: ["rejected"] };

const updateReturnStatus = async (id, status, user_id, storeId = null) => {
  if (!VALID_RETURN_STATUSES.includes(status)) {
    throw new AppError(`Invalid status. Allowed: ${VALID_RETURN_STATUSES.join(", ")}`, 400);
  }

  const ret = await getReturnById(id, null, storeId);

  if (ret.status === status) throw new AppError(`Return is already ${status}`, 409);

  const oldStatus = ret.status;
  const allowed = RETURN_STATUS_TRANSITIONS[oldStatus] || [];
  if (!allowed.includes(status)) {
    throw new AppError(`Cannot change a ${oldStatus} return to ${status}. Completed and approved returns are final.`, 400);
  }

  await sequelize.transaction(async (t) => {
    await ret.update({ status }, { transaction: t });
  });

  await auditLog.log({
    store_id: ret.store_id,
    user_id,
    module: "returns",
    action: "update_status",
    reference_type: "return",
    reference_id: id,
    old_values: { status: oldStatus },
    new_values: { status },
  });

  return getReturnById(id);
};

module.exports = {
  getAllReturns,
  getReturnById,
  createReturn,
  requestCustomerReturn,
  approveCustomerReturn,
  rejectCustomerReturn,
  updateReturnStatus,
};
