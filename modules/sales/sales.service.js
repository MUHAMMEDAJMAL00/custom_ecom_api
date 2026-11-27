"use strict";

const {
  Sale,
  SaleItem,
  SalePayment,
  Product,
  ProductVariant,
  Customer,
  Store,
  User,
  ProductInventory,
  ProductBatch,
  StockMovement,
  LoyaltyTransaction,
  OfferAuditLog,
  AccountLedger,
  StoreProductPrice,
  CashRegister,
  CashMovement,
  Return,
  ReturnItem,
  TaxGroup,
  Seller,
  SellerPayout,
  SellerClawback,
  RazorpayOrder,
  Discount,
  DiscountTier,
  OfferProduct,
  JournalEntry,
  JournalEntryLine,
  CustomerPayment,
  sequelize,
} = require("../../database/index");
const jeSvc = require("../journalEntries/journalEntries.service");
const AppError = require("../../utils/AppError");
const env = require("../../config/env");
const auditLog = require("../auditLog/auditLog.service");
const ledger  = require("../accountLedger/accountLedger.service");
const fLedger = require("../shared/financialLedger.service");
const { linePlatformProfit, saleNetFigures, saleFinancialsPosted } = require("../../utils/saleProfit");
const { claimUsage, decrementUsage, validateDiscountCode } = require("../discounts/discount.service");
const configService = require("../config/config.service");
const orderNotifications = require("../order-notifications/order-notifications.service");
const razorpay = require("../storefront/razorpay.service");
const commission = require("../sellers/commission");
const { pageParams } = require("../../utils/paginate");
const { Op } = require("sequelize");

const round2 = (n) => Math.round((parseFloat(n) || 0) * 100) / 100;

// "credit" is a promise to pay later, not money received; it never counts as paid.
const moneyPayments = (payments) =>
  (payments || []).filter((p) => p.payment_method !== "credit" && parseFloat(p.amount || 0) > 0);

// Money actually kept by the shop. A cash tender above the bill is change handed back,
// not a payment, so the excess is removed (cash first) before anything is stored.
const applyPayments = (payments, totalAmount) => {
  const money = moneyPayments(payments).map((p) => ({ ...p, amount: round2(p.amount) }));
  let excess = round2(money.reduce((s, p) => s + p.amount, 0) - round2(totalAmount));
  const ordered = [
    ...money.filter((p) => (p.payment_method || "").toLowerCase() === "cash"),
    ...money.filter((p) => (p.payment_method || "").toLowerCase() !== "cash"),
  ];
  for (const p of ordered) {
    if (excess <= 0) break;
    const cut = Math.min(p.amount, excess);
    p.amount = round2(p.amount - cut);
    excess = round2(excess - cut);
  }
  const creditRows = (payments || []).filter((p) => p.payment_method === "credit" && parseFloat(p.amount || 0) > 0);
  return [...money.filter((p) => p.amount > 0), ...creditRows];
};

// Debit lines for money actually received. Any amount over the sale total (change handed
// back) is taken off the cash line first so the entry stays balanced.
const paymentDebitLines = (payments, totalAmount) => {
  const lines = moneyPayments(payments).map((p) => ({
    mappingKey: fLedger.paymentMethodToMappingKey(p.payment_method),
    method: (p.payment_method || "").toLowerCase(),
    debit: round2(p.amount),
    credit: 0,
  }));
  let excess = round2(lines.reduce((s, l) => s + l.debit, 0) - totalAmount);
  const ordered = [...lines.filter((l) => l.method === "cash"), ...lines.filter((l) => l.method !== "cash")];
  for (const l of ordered) {
    if (excess <= 0) break;
    const cut = Math.min(l.debit, excess);
    l.debit = round2(l.debit - cut);
    excess = round2(excess - cut);
  }
  return lines.filter((l) => l.debit > 0).map(({ method, ...l }) => l);
};

// Journal lines for a sale: revenue + tax, one debit per tender received, the unpaid
// part on the debtor account, and cost of goods. Stock the shop owns leaves Stock In
// Hand; a marketplace line instead creates a Seller Payable for the seller's share, so
// the platform's profit on that line is only its commission (less tax).
const saleJournalLines = ({
  customer_id, total_amount, tax_amount, total_cost, own_cost, seller_earning, shipping_cost, payments,
}) => {
  const total = round2(total_amount);
  const taxAmt = round2(tax_amount);
  const sellerShare = round2(seller_earning);
  const ownCost = round2(own_cost !== undefined ? own_cost : round2(total_cost) - sellerShare);
  const lines = [];
  const received = paymentDebitLines(payments, total);
  const receivedTotal = round2(received.reduce((s, l) => s + l.debit, 0));

  if (customer_id) {
    lines.push({ mappingKey: "default_debtor", debit: total, credit: 0 });
    for (const l of received) {
      lines.push(l);
      lines.push({ mappingKey: "default_debtor", debit: 0, credit: l.debit });
    }
  } else {
    lines.push(...received);
    const unpaid = round2(total - receivedTotal);
    if (unpaid > 0) lines.push({ mappingKey: "default_debtor", debit: unpaid, credit: 0 });
  }
  lines.push({ mappingKey: "sales_products", debit: 0, credit: round2(total - taxAmt) });
  if (taxAmt > 0) lines.push({ mappingKey: "sale_tax_payable", debit: 0, credit: taxAmt });

  if (ownCost > 0) {
    lines.push({ mappingKey: "cost_of_goods_sold", debit: ownCost, credit: 0 });
    lines.push({ mappingKey: "stock_in_hand", debit: 0, credit: ownCost });
  }
  if (sellerShare > 0) {
    lines.push({ mappingKey: "cost_of_goods_sold", debit: sellerShare, credit: 0 });
    lines.push({ mappingKey: "seller_payable", debit: 0, credit: sellerShare });
  }
  const courierCost = round2(shipping_cost);
  if (courierCost > 0) {
    // Courier bill is a selling expense; it is owed until the courier is paid.
    lines.push({ mappingKey: "general_expenses", debit: courierCost, credit: 0 });
    lines.push({ mappingKey: "default_creditor", debit: 0, credit: courierCost });
  }
  return lines;
};

// All completed/approved returns for a set of sales, with their lines.
const completedReturnsForSales = async (saleIds, t = null) => {
  const map = new Map();
  if (!saleIds.length) return map;
  const rows = await Return.findAll({
    where: { sale_id: { [Op.in]: saleIds }, status: { [Op.in]: ["completed", "approved"] } },
    include: [{ model: ReturnItem, as: "items" }],
    ...(t ? { transaction: t } : {}),
  });
  for (const row of rows) {
    const list = map.get(row.sale_id) || [];
    list.push(row);
    map.set(row.sale_id, list);
  }
  return map;
};

// ─── Statuses of a live (not draft/cancelled) sale ─────────────────────────────
const ACTIVE_STATUSES = ["completed", "confirmed", "processing", "shipped", "delivered"];

// Allowed status changes. Returns are handled by the returns module, never here.
const STATUS_TRANSITIONS = {
  pending: ["confirmed", "processing", "shipped", "delivered", "completed", "cancelled"],
  confirmed: ["processing", "shipped", "delivered", "cancelled"],
  processing: ["shipped", "delivered", "cancelled"],
  shipped: ["delivered", "cancelled"],
  // Online orders placed before the confirmed status existed were saved as completed
  completed: ["processing", "shipped", "delivered", "cancelled"],
  delivered: [],
  cancelled: [],
  returned: [],
  partial_return: [],
};

// ─── Generate Invoice Number ──────────────────────────────────────────────────
const generateInvoiceNumber = async (t = null) => {
  const today = new Date();
  const prefix = `INV-${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, "0")}${String(today.getDate()).padStart(2, "0")}`;
  const last = await Sale.findOne({
    where: { invoice_number: { [Op.like]: `${prefix}-%` } },
    order: [["id", "DESC"]],
    attributes: ["invoice_number"],
    ...(t ? { lock: t.LOCK.UPDATE, transaction: t } : {}),
  });
  if (!last) return `${prefix}-0001`;
  const seq = parseInt(last.invoice_number.split("-").pop()) || 0;
  return `${prefix}-${String(seq + 1).padStart(4, "0")}`;
};

// ─── Marketplace commission for a sale line ───────────────────────────────────
// Commission is taken on the line total the customer pays (tax included, before any
// order-level coupon — coupons are platform-funded). The rate is captured on the line so
// later rate changes never rewrite past earnings.
const sellerCommission = async (seller_id, line_total, t) => {
  if (!seller_id) return { seller_id: null, commission_rate: null, commission_amount: 0, seller_earning: 0 };
  const seller = await Seller.findByPk(seller_id, { attributes: ["id", "commission_rate"], transaction: t });
  // Seller's own rate, else the marketplace default set in admin (see sellers/commission.js)
  const rate = await commission.rateFor(seller);
  return { seller_id, commission_rate: rate, ...commission.split(line_total, rate) };
};

// ─── Calculate Item Totals ────────────────────────────────────────────────────
const calculateItem = (item) => {
  const subtotal = parseFloat(item.unit_price) * parseFloat(item.quantity);
  let discount_amount = 0;

  if (item.discount_type === "flat") {
    discount_amount = parseFloat(item.discount_value || 0) * parseFloat(item.quantity);
  } else if (item.discount_type === "percent") {
    discount_amount = (subtotal * parseFloat(item.discount_value || 0)) / 100;
  }

  const after_discount = subtotal - discount_amount;
  const rate = parseFloat(item.tax_rate || 0);
  const tax_included = item.tax_included === 1;
  const invoice_tax_mode = item.invoice_tax_mode || "product";

  let tax_amount, total_price, base_price;

  if (invoice_tax_mode !== "product") {
    tax_amount = 0;
    total_price = after_discount;
    base_price = after_discount;
  } else if (tax_included && rate > 0) {
    tax_amount = (after_discount * rate) / (100 + rate);
    base_price = after_discount - tax_amount;
    total_price = after_discount;
  } else {
    tax_amount = (after_discount * rate) / 100;
    base_price = after_discount;
    total_price = after_discount + tax_amount;
  }

  return { discount_amount, tax_amount, total_price, base_price };
};

// ─── Compute tax breakdown (CGST/SGST) ──────────────────────────────────────
const computeTaxBreakdown = (totalTax, taxGroup) => {
  if (!totalTax || totalTax <= 0) return [];
  if (taxGroup && Array.isArray(taxGroup.components) && taxGroup.components.length) {
    const totalRate = taxGroup.components.reduce((s, c) => s + parseFloat(c.rate || 0), 0);
    if (totalRate <= 0) {
      const half = parseFloat((totalTax / 2).toFixed(2));
      return [
        { name: "CGST", amount: half },
        { name: "SGST", amount: totalTax - half },
      ];
    }
    return taxGroup.components.map((c) => ({
      name: c.name,
      rate: parseFloat(c.rate || 0),
      amount: parseFloat(((totalTax * parseFloat(c.rate || 0)) / totalRate).toFixed(2)),
    }));
  }
  const half = parseFloat((totalTax / 2).toFixed(2));
  return [
    { name: "CGST", amount: half },
    { name: "SGST", amount: totalTax - half },
  ];
};

// ─── Get All Sales ────────────────────────────────────────────────────────────
const getAllSales = async ({
  store_id,
  page = 1,
  limit = 20,
  search,
  status,
  payment_status,
  source,
  from,
  to,
} = {}) => {
  const paging = pageParams({ page, limit });
  // Same store scope for every source, so listed orders are ones this user can manage
  const where = store_id ? { store_id } : {};
  if (status) where.status = status;
  if (payment_status) where.payment_status = payment_status;
  if (source) where.source = source;
  if (from || to) {
    where.sale_date = {};
    if (from) {
      where.sale_date[Op.gte] = from + " 00:00:00";
    }
    if (to) {
      where.sale_date[Op.lte] = to + " 23:59:59";
    }
  }
  if (search) {
    const customerIds = await Customer.findAll({
      where: { name: { [Op.like]: `%${search}%` } },
      attributes: ["id"],
      raw: true,
    }).then((rows) => rows.map((r) => r.id));

    where[Op.or] = [
      { invoice_number: { [Op.like]: `%${search}%` } },
    ];
    if (customerIds.length) {
      where[Op.or].push({ customer_id: { [Op.in]: customerIds } });
    }
  }
  const { count, rows } = await Sale.findAndCountAll({
    where,
    include: [
      { model: Customer, attributes: ["id", "name", "phone"], required: false },
      { model: User, attributes: ["id", "name"], required: false },
      { model: Store, attributes: ["id", "name", "code", "gstin"], required: false },
      { model: SaleItem, as: "items", attributes: ["id", "product_id", "product_name", "quantity", "unit_price", "total_price", "discount_amount", "tax_amount", "purchase_price", "seller_id", "commission_rate", "commission_amount", "seller_earning"], required: false },
      { model: TaxGroup, as: "TaxGroup", attributes: ["id", "name", "rate", "tax_type", "components"], required: false },
    ],
    order: [["created_at", "DESC"]],
    limit: paging.limit,
    offset: paging.offset,
    distinct: true,
  });
  const returnsBySale = await completedReturnsForSales(rows.map((s) => s.id));
  return {
    total: count,
    page: paging.page,
    limit: paging.limit,
    total_pages: Math.ceil(count / paging.limit),
    data: rows.map((sale) => {
      const s = sale.toJSON ? sale.toJSON() : sale;
      const net = saleFinancialsPosted(s)
        ? saleNetFigures(s, returnsBySale.get(s.id) || [])
        : { profit: 0, netRevenue: parseFloat(s.total_amount || 0), returnFinal: 0 };
      s.total_profit = net.profit;
      s.net_amount = net.netRevenue;
      s.return_amount = net.returnFinal;
      s.tax_breakdown = computeTaxBreakdown(parseFloat(s.tax_amount || 0), s.TaxGroup);
      return s;
    }),
  };
};

// ─── Get Sale By ID ───────────────────────────────────────────────────────────
const getSaleById = async (id, t = null, storeId = null) => {
  const where = { id };
  if (storeId != null) where.store_id = parseInt(storeId, 10);
  const options = {
    where,
    include: [
      { model: Customer, attributes: ["id", "name", "phone"] },
      { model: User, attributes: ["id", "name"] },
      { model: Store, attributes: ["id", "name", "code", "gstin"] },
      {
        model: SaleItem,
        as: "items",
        include: [
          /* Fallback: if product_name was not stored on the row, pull from Product */
          { model: Product, attributes: ["id", "name", "sku"], required: false },
          { model: ProductVariant, attributes: ["id", "variant_name", "sku", "selling_price"], required: false },
        ],
      },
      { model: SalePayment, as: "payments" },
      { model: TaxGroup, as: "TaxGroup", attributes: ["id", "name", "rate", "tax_type", "components"], required: false },
    ],
  };
  if (t) options.transaction = t;

  const sale = await Sale.findOne(options);
  if (!sale) throw new AppError("Sale not found", 404);

  const plain = sale.toJSON ? sale.toJSON() : sale;
  if (plain.items) {
    plain.items = plain.items.map((item) => {
      const cost = item.seller_id == null
        ? parseFloat(item.purchase_price || 0) * parseFloat(item.quantity || 0)
        : parseFloat(item.seller_earning || 0);
      return {
        ...item,
        cost: parseFloat(cost.toFixed(2)),
        profit: linePlatformProfit(item),
      };
    });
  }
  const returnsBySale = await completedReturnsForSales([plain.id], t);
  const net = saleFinancialsPosted(plain)
    ? saleNetFigures(plain, returnsBySale.get(plain.id) || [])
    : { profit: 0, netRevenue: parseFloat(plain.total_amount || 0), returnFinal: 0 };
  plain.total_profit = net.profit;
  plain.net_amount = net.netRevenue;
  plain.return_amount = net.returnFinal;
  plain.tax_breakdown = computeTaxBreakdown(parseFloat(plain.tax_amount || 0), plain.TaxGroup);

  return plain;
};

// ─── Create Sale ──────────────────────────────────────────────────────────────
// opts.trustedPrices: unit prices were resolved server-side (storefront checkout).
// opts.canOverridePrice: the cashier may sell below/above the list price and backdate.
const CREATE_STATUSES = ["completed", "pending", "confirmed"];

const createSale = async (data, user_id, opts = {}) => {
  const { trustedPrices = false, canOverridePrice = false } = opts;
  const {
    store_id,
    customer_id,
    items,
    payments,
    discount_type,
    discount_value,
    promo_discount_id,
    promo_discount_amount,
    promo_code = null,
    shipping_charge,
    shipping_cost = 0,
    notes,
    status,
    sale_date,
    invoice_tax_mode = "product",
    invoice_tax_group_id = null,
    source = "pos",
    shipping_address = null,
  } = data;

  // Validate store and read negative-stock setting
  const store = await Store.findByPk(store_id, {
    attributes: ["id", "allow_negative_stock"],
  });
  if (!store) throw new AppError("Store not found", 404);
  const allowNegativeStock = !!store.allow_negative_stock;

  // Validate customer if provided
  if (customer_id) {
    const customer = await Customer.findByPk(customer_id, {
      attributes: ["id"],
    });
    if (!customer) throw new AppError("Customer not found", 404);
  }

  if (invoice_tax_mode === "invoice" && !invoice_tax_group_id) {
    throw new AppError("Invoice Tax mode requires a Tax Group selection", 400);
  }

  // Returns, cancellations and deliveries happen through their own flows, never at creation
  if (status && !CREATE_STATUSES.includes(status)) {
    throw new AppError(`A new sale cannot start as ${status}`, 400);
  }
  if (discount_type === "percent" && parseFloat(discount_value || 0) > 100) {
    throw new AppError("Discount cannot be more than 100%", 400);
  }
  for (const item of items) {
    if (item.discount_type === "percent" && parseFloat(item.discount_value || 0) > 100) {
      throw new AppError("Item discount cannot be more than 100%", 400);
    }
    if (!trustedPrices) {
      // List price: variant price, else this branch's price, else the product price
      const p = await Product.findByPk(item.product_id, { attributes: ["id", "selling_price"] });
      if (!p) throw new AppError(`Product ID ${item.product_id} not found`, 404);
      let listPrice = parseFloat(p.selling_price || 0);
      const v = item.variant_id
        ? await ProductVariant.findOne({ where: { id: item.variant_id, product_id: p.id }, attributes: ["selling_price"] })
        : null;
      if (v && v.selling_price != null) {
        listPrice = parseFloat(v.selling_price);
      } else {
        const storePrice = await StoreProductPrice.findOne({ where: { store_id, product_id: p.id } });
        if (storePrice) listPrice = parseFloat(storePrice.price);
      }
      const sent = parseFloat(item.unit_price);
      if (!sent || (!canOverridePrice && Math.abs(sent - listPrice) > 0.005)) item.unit_price = listPrice;
    }
    if (item.discount_type === "flat" && parseFloat(item.discount_value || 0) > parseFloat(item.unit_price)) {
      throw new AppError("Item discount cannot be more than the item price", 400);
    }
  }

  // A promo is never trusted from the client: the code is re-validated here and the
  // discount amount recomputed from the cart. Usage is claimed inside the transaction.
  let promo = null;
  if (promo_discount_id) {
    const code = (promo_code || data.discount_code || "").trim();
    // Without a code only an auto-apply offer (a discount that has no code) is accepted
    let autoOffer;
    if (!code) {
      autoOffer = await Discount.findOne({
        where: { id: promo_discount_id, code: null, store_id },
        include: [
          { model: DiscountTier, as: "tiers" },
          { model: OfferProduct, as: "OfferProducts", attributes: ["product_id"], required: false },
        ],
      });
      if (!autoOffer) throw new AppError("A coupon code is required to apply a promo discount", 400);
    }
    const promoLines = [];
    for (const item of items) {
      const p = await Product.findByPk(item.product_id, { attributes: ["id", "category_id", "selling_price"] });
      if (!p) throw new AppError(`Product ID ${item.product_id} not found`, 404);
      promoLines.push({
        product_id: p.id,
        category_id: p.category_id,
        quantity: parseFloat(item.quantity),
        unit_price: parseFloat(item.unit_price || p.selling_price || 0),
      });
    }
    const redemption = await validateDiscountCode({
      store_id,
      code,
      _discount: autoOffer,
      customer_id,
      cart_total: promoLines.reduce((sum, l) => sum + l.unit_price * l.quantity, 0),
      items: promoLines,
    });
    if (redemption.discount_id !== parseInt(promo_discount_id, 10)) {
      throw new AppError("The coupon code does not match the selected promo", 400);
    }
    promo = { id: redemption.discount_id, code: redemption.code, amount: parseFloat(redemption.discount_amount || 0) };
  }

  const newSale = await sequelize.transaction(async (t) => {
    const saleStatus = status || "completed";
    const isPendingOnline = saleStatus === "pending" && source === "online";
    const isActive = ACTIVE_STATUSES.includes(saleStatus);
    let subtotal = 0;
    let total_tax = 0;
    let total_item_disc = 0;
    let own_cost = 0;
    let seller_cost = 0;
    const saleItems = [];
    const pendingMovements = []; // collected here; created after Sale exists so reference_id is available

    // Process each item
    for (const item of items) {
      const product = await Product.findByPk(item.product_id, {
        attributes: [
          "id",
          "name",
          "sku",
          "selling_price",
          "tax_rate",
          "is_service",
          "tax_included",
          "purchase_price",
          "seller_id",
        ],
        transaction: t,
      });
      if (!product)
        throw new AppError(`Product ID ${item.product_id} not found`, 404);

      let variant = null;
      if (item.variant_id) {
        // The variant must belong to this product, or its price/stock could be mixed in
        variant = await ProductVariant.findOne({
          where: { id: item.variant_id, product_id: product.id },
          attributes: ["id", "variant_name", "sku", "purchase_price", "selling_price"],
          transaction: t,
        });
        if (!variant) throw new AppError(`Variant ${item.variant_id} does not belong to ${product.name}`, 400);
      }

      // Price resolution order: store override → product default → item.unit_price
      if (item.unit_price == null || item.unit_price === 0) {
        const storePrice = await StoreProductPrice.findOne({
          where: { store_id, product_id: item.product_id },
          transaction: t,
        });
        item.unit_price = storePrice ? parseFloat(storePrice.price) : parseFloat(product.selling_price);
      }

      // Check and deduct inventory (skip service products and drafts). Pending online
      // orders deduct too, so stock is reserved and concurrent COD orders cannot oversell.
      const shouldCheckStock = !product.is_service && (isActive || isPendingOnline);
      if (shouldCheckStock) {
        const variantId = item.variant_id || null;
        const inventory = await ProductInventory.findOne({
          where: { product_id: item.product_id, variant_id: variantId, store_id },
          transaction: t,
          lock: t.LOCK.UPDATE,
        });

        // No inventory record = not tracked for this store. Online buyers can't be sold
        // stock that was never recorded, so for them it counts as zero.
        if (!inventory && source === "online" && !allowNegativeStock) {
          throw new AppError(`${product.name} is out of stock`, 400);
        }
        if (inventory) {
          const available = parseFloat(inventory.quantity);
          const requested_qty = parseFloat(item.quantity);

          if (available < requested_qty && !allowNegativeStock) {
            throw new AppError(
              `Insufficient stock for ${product.name}. Available: ${available}`,
              400,
            );
          }

          {
            const qty_before = available;
            const qty_after = available - requested_qty;
            const isBackorder = qty_after < 0;

            await inventory.update({ quantity: qty_after }, { transaction: t });

            // --- FIFO Batch Deduction ---
            let remaining_to_deduct = requested_qty;
            const active_batches = await ProductBatch.findAll({
              where: {
                product_id: item.product_id,
                variant_id: variantId,
                store_id,
                is_active: 1,
                current_quantity: { [Op.gt]: 0 },
              },
              order: [
                ["expiry_date", "ASC"],
                ["id", "ASC"],
              ],
              transaction: t,
              lock: t.LOCK.UPDATE,
            });

            const batches_used = [];

            for (const batch of active_batches) {
              if (remaining_to_deduct <= 0) break;

              const batch_qty = parseFloat(batch.current_quantity);
              const deduct_from_this_batch = Math.min(batch_qty, remaining_to_deduct);

              await batch.update(
                {
                  current_quantity: batch_qty - deduct_from_this_batch,
                },
                { transaction: t },
              );

              batches_used.push({
                batch_id: batch.id,
                batch_number: batch.batch_number,
                quantity: deduct_from_this_batch,
              });

              remaining_to_deduct -= deduct_from_this_batch;
            }

            let notes = "";
            if (batches_used.length) {
              notes = `Batches: ${batches_used.map((b) => `${b.batch_number}(${b.quantity})`).join(", ")}`;
            }
            if (remaining_to_deduct > 0) {
              notes += (notes ? " | " : "") + `Backorder: ${remaining_to_deduct}`;
            }

            pendingMovements.push({
              product_id: item.product_id,
              variant_id: variantId,
              store_id,
              user_id,
              movement_type: "sale",
              reference_type: "sale",
              quantity_before: qty_before,
              quantity_change: -requested_qty,
              quantity_after: qty_after,
              is_backorder: isBackorder ? 1 : 0,
              notes,
            });
          }
        }
      }

      const { discount_amount, tax_amount, total_price, base_price } = calculateItem({
        ...item,
        tax_rate: item.tax_rate ?? product.tax_rate,
        tax_included: product.tax_included,
        invoice_tax_mode,
      });

      const line_cost = parseFloat((variant ? variant.purchase_price : product.purchase_price) || 0);
      const commissionInfo = await sellerCommission(product.seller_id, total_price, t);
      if (commissionInfo.seller_id) seller_cost += parseFloat(commissionInfo.seller_earning || 0);
      else own_cost += line_cost * parseFloat(item.quantity);

      subtotal += base_price;
      total_tax += tax_amount;
      total_item_disc += discount_amount;

      saleItems.push({
        product_id: product.id,
        variant_id: item.variant_id || null,
        product_name: variant ? variant.variant_name : product.name,
        product_sku: variant ? variant.sku : product.sku,
        quantity: item.quantity,
        unit_price: item.unit_price,
        discount_type: item.discount_type || "none",
        discount_value: item.discount_value || 0,
        discount_amount,
        tax_rate: item.tax_rate ?? product.tax_rate,
        tax_amount,
        total_price,
        purchase_price: line_cost,
        ...commissionInfo,
      });
    }

    const total_cost = round2(own_cost + seller_cost);
    const seller_earning_total = round2(seller_cost);

    // Sale-level discount (manual cashier input)
    let sale_discount = 0;
    if (discount_type === "flat") {
      sale_discount = parseFloat(discount_value || 0);
    } else if (discount_type === "percent") {
      sale_discount = (subtotal * parseFloat(discount_value || 0)) / 100;
    }

    if (sale_discount > subtotal + 0.005) {
      throw new AppError("Discount cannot be more than the sale subtotal", 400);
    }

    // Promo code discount (server-validated above)
    const promo_discount = promo ? Math.min(promo.amount, Math.max(subtotal - sale_discount, 0)) : 0;

    const taxable_base = subtotal - sale_discount - promo_discount;

    // Order-level discounts lower the taxable value, so product tax shrinks by the same share
    if (invoice_tax_mode === "product" && subtotal > 0 && taxable_base < subtotal) {
      total_tax = total_tax * (taxable_base / subtotal);
    }

    let invoice_tax_percentage = null;
    let invoice_tax_amount = null;
    let invoice_tax_exclusive = true;

    if (invoice_tax_mode === "invoice" && invoice_tax_group_id) {
      const taxGroup = await TaxGroup.findByPk(invoice_tax_group_id, {
        attributes: ["id", "rate", "tax_type", "store_id"],
        transaction: t,
      });
      if (taxGroup) {
        if (taxGroup.store_id && parseInt(taxGroup.store_id) !== parseInt(store_id)) {
          throw new AppError("Tax group does not belong to this store", 400);
        }
        invoice_tax_exclusive = taxGroup.tax_type === "exclusive";
        invoice_tax_percentage = parseFloat(taxGroup.rate);
        invoice_tax_amount = invoice_tax_exclusive
          ? (taxable_base * invoice_tax_percentage) / 100
          : (taxable_base * invoice_tax_percentage) / (100 + invoice_tax_percentage);
        total_tax = invoice_tax_amount;
      }
    } else if (invoice_tax_mode === "exempt") {
      total_tax = 0;
    }

    const shipping = parseFloat(shipping_charge || 0);
    const raw_total = invoice_tax_mode === "invoice" && invoice_tax_group_id
      ? taxable_base + (invoice_tax_exclusive ? total_tax : 0) + shipping
      : taxable_base + total_tax + shipping;
    const round_off = Math.round(raw_total) - raw_total;
    const total_amount = raw_total + round_off;

    // Payment totals (a "credit" tender is an IOU, not money received)
    const settledPayments = applyPayments(payments, total_amount);
    const paid_amount = round2(moneyPayments(settledPayments).reduce((sum, p) => sum + parseFloat(p.amount), 0));
    const due_amount = round2(total_amount - paid_amount);

    if (!customer_id && due_amount > 0.005 && isActive) {
      throw new AppError("A walk-in sale must be paid in full. Select a customer to sell on credit.", 400);
    }

    let payment_status = "unpaid";
    if (paid_amount >= total_amount) payment_status = "paid";
    else if (paid_amount > 0) payment_status = "partial";

    // Credit limit enforcement for credit sales (skip pending online orders)
    if (customer_id && due_amount > 0 && !isPendingOnline) {
        const cust = await Customer.findByPk(customer_id, {
          attributes: ["id", "balance", "credit_limit"],
          transaction: t,
          lock: t.LOCK.UPDATE,
        });
      if (cust && cust.credit_limit !== null) {
        const projected = parseFloat(cust.balance || 0) + parseFloat(due_amount);
        if (projected > parseFloat(cust.credit_limit)) {
          throw new AppError(
            `Credit limit exceeded. Limit: ₹${cust.credit_limit}, Current balance: ₹${parseFloat(cust.balance || 0).toFixed(2)}, Additional due: ₹${parseFloat(due_amount).toFixed(2)}`,
            400,
          );
        }
      }
    }

    // Claim the coupon before this sale exists, so the per-customer count only sees
    // earlier orders. Locks the discount row until the transaction ends.
    if (promo && promo_discount > 0) {
      await claimUsage({ discount_id: promo.id, customer_id, t });
    }

    // Generate invoice number (inside transaction with lock — prevents duplicates)
    const invoice_number = await generateInvoiceNumber(t);
    const effectiveSaleDate = canOverridePrice && sale_date ? sale_date : new Date();

    // Create sale
    const sale = await Sale.create(
      {
        invoice_number,
        store_id,
        user_id,
        customer_id: customer_id || null,
        // Only owners/admins may backdate a sale
        sale_date: effectiveSaleDate,
        status: status || "completed",
        source,
        subtotal,
        discount_type: discount_type || "none",
        discount_value: discount_value || 0,
        discount_amount: sale_discount + promo_discount + total_item_disc,
        tax_amount: total_tax,
        shipping_charge: shipping,
        shipping_cost: round2(shipping_cost),
        round_off,
        total_amount,
        total_cost,
        paid_amount,
        due_amount,
        payment_status,
        // Pending COD/POS orders have no ledger yet; set when financials are posted.
        financials_posted: isActive ? 1 : 0,
        financials_posted_at: isActive ? effectiveSaleDate : null,
        notes: notes || null,
        invoice_tax_mode,
        invoice_tax_group_id,
        invoice_tax_percentage,
        invoice_tax_amount,
        discount_id: promo && promo_discount > 0 ? promo.id : null,
        coupon_code: promo && promo_discount > 0 ? promo.code : null,
        coupon_discount: promo_discount,
        ...(shipping_address ? {
          shipping_name: shipping_address.name || null,
          shipping_phone: shipping_address.phone || null,
          shipping_address: shipping_address.address || null,
          shipping_city: shipping_address.city || null,
          shipping_state: shipping_address.state || null,
          shipping_postal_code: shipping_address.postal_code || null,
          shipping_country: shipping_address.country || null,
        } : {}),
      },
      { transaction: t },
    );

    // Count promo redemptions for every sale that used one, including pending
    // online orders — otherwise usage/per-customer limits could be bypassed with COD.
    if (promo && promo_discount > 0) {

      await OfferAuditLog.create(
        {
          store_id:        store_id,
          sale_id:         sale.id,
          offer_id:        promo.id,
          product_id:      null,
          quantity:        null,
          base_amount:     parseFloat(subtotal.toFixed(2)),
          discount_amount: parseFloat(promo_discount.toFixed(2)),
          final_amount:    parseFloat((subtotal - promo_discount).toFixed(2)),
          trigger_source:  "code",
          tax_applied_before: 1,
          conflict_resolution: null,
          is_refunded:     0,
        },
        { transaction: t },
      );
    }

    // Create stock movements now that we have the sale id
    if (pendingMovements.length) {
      await StockMovement.bulkCreate(
        pendingMovements.map((m) => ({ ...m, reference_id: sale.id })),
        { transaction: t },
      );
    }

    // Create sale items
    await SaleItem.bulkCreate(
      saleItems.map((i) => ({ ...i, sale_id: sale.id })),
      { transaction: t },
    );

    // Create payments (change already removed from cash; credit rows stay as IOUs)
    await SalePayment.bulkCreate(
      settledPayments.map((p) => ({
        sale_id: sale.id,
        payment_method: p.payment_method,
        payment_source_name: p.payment_source_name || null,
        amount: p.amount,
        reference_number: p.reference_number || null,
        notes: p.notes || null,
        payment_date: new Date(),
      })),
      { transaction: t },
    );

    // ─── For pending online orders, skip cash register, loyalty, ledger, etc. ──
    if (!isPendingOnline) {

      // ─── Update Cash Register for cash payments ───────────────────────────
      const cashPayments = (settledPayments || []).filter(
        (p) => (p.payment_method || "").toLowerCase() === "cash",
      );
      if (cashPayments.length > 0) {
        const cashTotal = cashPayments.reduce(
          (s, p) => s + parseFloat(p.amount || 0),
          0,
        );
          const register = await CashRegister.findOne({
            where: { store_id, status: "open" },
            transaction: t,
            lock: t.LOCK.UPDATE,
          });
        if (register) {
          const newBalance =
            parseFloat(register.expected_balance) + cashTotal;
          await register.update(
            { expected_balance: newBalance },
            { transaction: t },
          );
          await CashMovement.create(
            {
              cash_register_id: register.id,
              store_id,
              user_id,
              movement_type: "cash_in",
              amount: cashTotal,
              reference_type: "sale",
              reference_id: sale.id,
              notes: `Cash sale ${sale.invoice_number}`,
            },
            { transaction: t },
          );
        }
      }

      // Update customer balance for credit sales
      if (customer_id && due_amount > 0) {
        await Customer.increment("balance", {
          by: parseFloat(due_amount.toFixed(2)),
          where: { id: customer_id },
          transaction: t,
        });
      }

      // ─── Loyalty Points: Burn + Earn ─────────────────────────────────────────
      if (customer_id && isActive) {
        const loyaltyPayment = settledPayments.find(
          (p) => p.payment_method === "loyalty_points",
        );

        if (loyaltyPayment) {
          let redeemRate = 1;
          const rcfg = await configService.getConfig("loyalty_redeem_rate", store_id || null);
          if (rcfg && rcfg.parsed_value) {
            const r = parseFloat(rcfg.parsed_value);
            if (!isNaN(r) && r > 0) redeemRate = r;
          }
          const pointsToRedeem = Math.round(parseFloat(loyaltyPayment.amount) * redeemRate);
          const customer = await Customer.findByPk(customer_id, {
            attributes: ["id", "loyalty_points"],
            transaction: t,
            lock: t.LOCK.UPDATE,
          });
          const available = parseInt(customer.loyalty_points) || 0;
          if (available < pointsToRedeem) {
            throw new AppError(
              `Insufficient loyalty points. Available: ${available}, required: ${pointsToRedeem}`,
              400,
            );
          }
          const balance_after = available - pointsToRedeem;
          await Customer.decrement("loyalty_points", {
            by: pointsToRedeem,
            where: { id: customer_id },
            transaction: t,
          });
          await LoyaltyTransaction.create(
            {
              customer_id,
              sale_id: sale.id,
              transaction_type: "redeem",
              points: -pointsToRedeem,
              balance_after,
              notes: `Points redeemed for sale ${sale.invoice_number}`,
            },
            { transaction: t },
          );
        }

        let earnRate = 1;
        const cfg = await configService.getConfig("loyalty_earn_rate", store_id || null);
        if (cfg && cfg.parsed_value) {
          const rate = parseFloat(cfg.parsed_value);
          if (!isNaN(rate) && rate > 0) earnRate = rate;
        }
        const earnedPoints = Math.floor(subtotal * earnRate);
        if (earnedPoints > 0) {
          const customer = await Customer.findByPk(customer_id, {
            attributes: ["loyalty_points"],
            transaction: t,
          });
          const currentPoints = parseInt(customer.loyalty_points) || 0;
          const balance_after = currentPoints + earnedPoints;
          await Customer.increment("loyalty_points", {
            by: earnedPoints,
            where: { id: customer_id },
            transaction: t,
          });
          await LoyaltyTransaction.create(
            {
              customer_id,
              sale_id: sale.id,
              transaction_type: "earn",
              points: earnedPoints,
              balance_after,
              notes: `Points earned for sale ${sale.invoice_number}`,
            },
            { transaction: t },
          );
        }
      }

      // ─── Account Ledger + Journal Entry ──────────────────────────────────────
      if (isActive) {
        await ledger.recordSale(
          {
            store_id,
            sale_id: sale.id,
            customer_id,
            total_amount,
            paid_amount,
            payments: settledPayments,
            invoice_number: sale.invoice_number,
            sale_date: sale.sale_date,
            created_by: user_id,
          },
          t,
        );

        const jeLines = saleJournalLines({
          customer_id, total_amount, tax_amount: sale.tax_amount, total_cost,
          own_cost, seller_earning: seller_earning_total, shipping_cost, payments: settledPayments,
        });
        await fLedger.postNamedJE({
          store_id, reference_type: "sale", reference_id: sale.id,
          date: sale.sale_date, description: `Sale ${sale.invoice_number}`,
          namedLines: jeLines, user_id,
        }, t);

      }
    }

    return {
      id: sale.id,
      public_id: sale.public_id,
      invoice_number: sale.invoice_number,
      total_amount: sale.total_amount,
      status: sale.status,
      source: sale.source,
      items_count: saleItems.length,
    };
  });

  // ─── Audit Log ────────────────────────────────────────────────────────────
  await auditLog.log({
    store_id,
    user_id,
    module: "sales",
    action: "create",
    reference_type: "sale",
    reference_id: newSale.id,
    new_values: {
      invoice_number: newSale.invoice_number,
      total_amount: newSale.total_amount,
      status: newSale.status,
      items_count: newSale.items_count,
    },
  });

  return getSaleById(newSale.id);
};

// ─── Get Sale By Invoice Number ───────────────────────────────────────────────
const getByInvoiceNumber = async (invoice_number, store_id = null) => {
  const where = { invoice_number };
  if (store_id != null) where.store_id = parseInt(store_id, 10);
  const sale = await Sale.findOne({
    where,
    include: [
      { model: Customer, attributes: ["id", "name", "phone"] },
      { model: User, attributes: ["id", "name"] },
      { model: Store, attributes: ["id", "name", "code", "gstin"] },
      {
        model: SaleItem,
        as: "items",
        include: [
          { model: Product, attributes: ["id", "name", "sku"], required: false },
          { model: ProductVariant, attributes: ["id", "variant_name", "sku", "selling_price"], required: false },
        ],
      },
      { model: SalePayment, as: "payments" },
      { model: TaxGroup, as: "TaxGroup", attributes: ["id", "name", "rate", "tax_type", "components"], required: false },
    ],
  });
  if (!sale) throw new AppError("Sale not found", 404);
  const plain = sale.toJSON ? sale.toJSON() : sale;
  plain.tax_breakdown = computeTaxBreakdown(parseFloat(plain.tax_amount || 0), plain.TaxGroup);
  return plain;
};

// ─── Execute stock deduction only (for pending → completed) ────────────
const executeStockActions = async (sale, user_id, store_id, t) => {
  const items = sale.items || [];
  const pendingMovements = [];

  const store = await Store.findByPk(store_id, {
    attributes: ["id", "allow_negative_stock"],
    transaction: t,
  });
  const allowNegativeStock = !!store?.allow_negative_stock;

  for (const item of items) {
    if (!item.product_id) continue;
    const variantId = item.variant_id || null;
    const inventory = await ProductInventory.findOne({
      where: { product_id: item.product_id, variant_id: variantId, store_id },
      transaction: t, lock: t.LOCK.UPDATE,
    });
    if (!inventory) continue;

    const available = parseFloat(inventory.quantity);
    const requested_qty = parseFloat(item.quantity);
    if (available < requested_qty && !allowNegativeStock) {
      throw new AppError(`Insufficient stock for ${item.product_name}. Available: ${available}`, 400);
    }

    const qty_before = available;
    const qty_after = available - requested_qty;
    const isBackorder = qty_after < 0;
    await inventory.update({ quantity: qty_after }, { transaction: t });

    let remaining_to_deduct = requested_qty;
    const active_batches = await ProductBatch.findAll({
      where: { product_id: item.product_id, variant_id: variantId, store_id, is_active: 1, current_quantity: { [Op.gt]: 0 } },
      order: [["expiry_date", "ASC"], ["id", "ASC"]],
      transaction: t, lock: t.LOCK.UPDATE,
    });

    const batches_used = [];
    for (const batch of active_batches) {
      if (remaining_to_deduct <= 0) break;
      const batch_qty = parseFloat(batch.current_quantity);
      const deduct_from_this_batch = Math.min(batch_qty, remaining_to_deduct);
      await batch.update({ current_quantity: batch_qty - deduct_from_this_batch }, { transaction: t });
      batches_used.push({ batch_id: batch.id, batch_number: batch.batch_number, quantity: deduct_from_this_batch });
      remaining_to_deduct -= deduct_from_this_batch;
    }

    let notes = "";
    if (batches_used.length) notes = `Batches: ${batches_used.map((b) => `${b.batch_number}(${b.quantity})`).join(", ")}`;
    if (remaining_to_deduct > 0) notes += (notes ? " | " : "") + `Backorder: ${remaining_to_deduct}`;

    pendingMovements.push({
      product_id: item.product_id, variant_id: variantId, store_id, user_id,
      movement_type: "sale", reference_type: "sale", reference_id: sale.id,
      quantity_before: qty_before, quantity_change: -requested_qty, quantity_after: qty_after,
      is_backorder: isBackorder ? 1 : 0, notes,
    });
  }

  if (pendingMovements.length) {
    await StockMovement.bulkCreate(pendingMovements, { transaction: t });
  }
};

// ─── Execute financial actions (journal, ledger, loyalty, payment) ──────
const executeFinancialActions = async (sale, user_id, store_id, t, markPaid = false) => {
  // Update customer balance. When the sale is paid now (COD on delivery) nothing is owed.
  const dueAmt = markPaid ? 0 : parseFloat(sale.due_amount || 0);
  if (sale.customer_id && dueAmt > 0) {
    await Customer.increment("balance", { by: parseFloat(dueAmt.toFixed(2)), where: { id: sale.customer_id }, transaction: t });
  }

  // Loyalty points
  if (sale.customer_id) {
    const payments = sale.payments || [];
    const loyaltyPayment = payments.find((p) => p.payment_method === "loyalty_points");
    if (loyaltyPayment) {
      let redeemRate = 1;
      const rcfg = await configService.getConfig("loyalty_redeem_rate", store_id || null);
      if (rcfg && rcfg.parsed_value) { const r = parseFloat(rcfg.parsed_value); if (!isNaN(r) && r > 0) redeemRate = r; }
      const pointsToRedeem = Math.round(parseFloat(loyaltyPayment.amount) * redeemRate);
      const customer = await Customer.findByPk(sale.customer_id, { attributes: ["id", "loyalty_points"], transaction: t, lock: t.LOCK.UPDATE });
      const available = parseInt(customer.loyalty_points) || 0;
      if (available < pointsToRedeem) throw new AppError(`Insufficient loyalty points. Available: ${available}, required: ${pointsToRedeem}`, 400);
      const balance_after = available - pointsToRedeem;
      await Customer.decrement("loyalty_points", { by: pointsToRedeem, where: { id: sale.customer_id }, transaction: t });
      await LoyaltyTransaction.create({ customer_id: sale.customer_id, sale_id: sale.id, transaction_type: "redeem", points: -pointsToRedeem, balance_after, notes: `Points redeemed for sale ${sale.invoice_number}` }, { transaction: t });
    }

    let earnRate = 1;
    const cfg = await configService.getConfig("loyalty_earn_rate", store_id || null);
    if (cfg && cfg.parsed_value) { const rate = parseFloat(cfg.parsed_value); if (!isNaN(rate) && rate > 0) earnRate = rate; }
    const earnedPoints = Math.floor(parseFloat(sale.subtotal || 0) * earnRate);
    if (earnedPoints > 0) {
      const customer = await Customer.findByPk(sale.customer_id, { attributes: ["loyalty_points"], transaction: t });
      const currentPoints = parseInt(customer.loyalty_points) || 0;
      await Customer.increment("loyalty_points", { by: earnedPoints, where: { id: sale.customer_id }, transaction: t });
      await LoyaltyTransaction.create({ customer_id: sale.customer_id, sale_id: sale.id, transaction_type: "earn", points: earnedPoints, balance_after: currentPoints + earnedPoints, notes: `Points earned for sale ${sale.invoice_number}` }, { transaction: t });
    }
  }

  // If delivered via COD, mark payment as paid (customer pays on delivery)
  if (markPaid) {
    const totalAmt = parseFloat(sale.total_amount);
    await Sale.update({ paid_amount: totalAmt, due_amount: 0, payment_status: "paid" }, { where: { id: sale.id }, transaction: t });
    // Record a cash payment for the full amount
    await SalePayment.create({ sale_id: sale.id, payment_method: "cash", amount: totalAmt, payment_date: new Date(), notes: "COD - paid on delivery" }, { transaction: t });

    // COD cash lands in the till when it is collected, not when the order was placed.
    const register = await CashRegister.findOne({
      where: { store_id, status: "open" },
      transaction: t,
      lock: t.LOCK.UPDATE,
    });
    if (register) {
      await register.update(
        { expected_balance: round2(parseFloat(register.expected_balance) + totalAmt) },
        { transaction: t },
      );
      await CashMovement.create({
        cash_register_id: register.id,
        store_id,
        user_id,
        movement_type: "cash_in",
        amount: totalAmt,
        reference_type: "sale_payment",
        reference_id: sale.id,
        notes: `COD collected for ${sale.invoice_number}`,
      }, { transaction: t });
    }
  }

  // Account ledger + journal entry
  const postedAt = new Date();
  await Sale.update(
    { financials_posted: 1, financials_posted_at: postedAt },
    { where: { id: sale.id }, transaction: t },
  );
  const currentSale = markPaid
    ? {
        ...(sale.toJSON?.() || sale),
        paid_amount: sale.total_amount,
        due_amount: 0,
        payment_status: "paid",
        payments: [{ payment_method: "cash", amount: parseFloat(sale.total_amount) }],
      }
    : sale;
  const totalAmt = parseFloat(currentSale.total_amount);
  const payAmt = parseFloat(currentSale.paid_amount || 0);

  await ledger.recordSale({
    store_id, sale_id: sale.id, customer_id: sale.customer_id,
    total_amount: totalAmt, paid_amount: payAmt,
    payments: currentSale.payments || [],
    invoice_number: sale.invoice_number, sale_date: postedAt, created_by: user_id,
  }, t);

  const jeLines = saleJournalLines({
    customer_id: sale.customer_id,
    total_amount: totalAmt,
    tax_amount: sale.tax_amount,
    total_cost: sale.total_cost,
    own_cost: round2((sale.items || []).reduce(
      (sum, item) => (item.seller_id ? sum : sum + parseFloat(item.purchase_price || 0) * parseFloat(item.quantity || 0)),
      0,
    )),
    seller_earning: round2((sale.items || []).reduce(
      (sum, item) => (item.seller_id ? sum + parseFloat(item.seller_earning || 0) : sum),
      0,
    )),
    shipping_cost: sale.shipping_cost,
    payments: currentSale.payments || [],
  });
  await fLedger.postNamedJE({
    store_id, reference_type: "sale", reference_id: sale.id,
    date: postedAt, description: `Sale ${sale.invoice_number}`,
    namedLines: jeLines, user_id,
  }, t);
};


// ─── Has this sale's stock been deducted (and not yet restored)? ──────────────
const stockIsDeducted = async (sale_id, t) => {
  const [deducted, restored] = await Promise.all([
    StockMovement.count({ where: { reference_type: "sale", reference_id: sale_id, movement_type: "sale" }, transaction: t }),
    StockMovement.count({ where: { reference_type: "sale", reference_id: sale_id, movement_type: "sale_reversal" }, transaction: t }),
  ]);
  return deducted > restored;
};

// ─── Refund a prepaid online order through Razorpay ───────────────────────────
// The Razorpay call runs only after the cancellation has committed, so a refund is never
// sent for an order that ends up still active. A refused refund is marked "failed" for
// finance to retry by hand.
const onlineRefundFor = async (sale, t) => {
  const paid = (sale.payments || []).find((p) => p.reference_number && parseFloat(p.amount) > 0);
  const rzpOrder = paid
    ? await RazorpayOrder.findOne({ where: { razorpay_payment_id: paid.reference_number }, transaction: t })
    : null;
  if (!rzpOrder || rzpOrder.is_mock) return null;
  return { payment_id: rzpOrder.razorpay_payment_id, paise: Math.round(parseFloat(sale.total_amount) * 100) };
};

const sendOnlineRefund = async (saleId, refund) => {
  try {
    const r = await razorpay.refundPayment(refund.payment_id, refund.paise);
    await Sale.update({ refund_status: "refunded", refund_reference: r.id }, { where: { id: saleId } });
  } catch (err) {
    console.error(`[refund] sale ${saleId} payment ${refund.payment_id}: ${err.message}`);
    await Sale.update({ refund_status: "failed" }, { where: { id: saleId } }).catch(() => {});
  }
};

// ─── Cancellation: exact reversal of what the sale posted ─────────────────────
const saleReversalRefs = async (sale, t) => {
  const custPaymentIds = (await CustomerPayment.findAll({
    where: { sale_id: sale.id, store_id: sale.store_id }, attributes: ["id"], transaction: t,
  })).map((p) => p.id);
  const refs = (saleTypes) => {
    const or = [{ reference_type: { [Op.in]: saleTypes }, reference_id: sale.id }];
    if (custPaymentIds.length) or.push({ reference_type: "customer_payment", reference_id: { [Op.in]: custPaymentIds } });
    return { store_id: sale.store_id, [Op.or]: or };
  };
  return { journalWhere: refs(["sale", "sale_payment"]), ledgerWhere: refs(["sales", "sale_payment"]) };
};

// Mirror of every journal entry for the sale, its payments and customer payments against
// it: revenue, tax, cost of goods, debtor and money received all come back to zero.
const reverseSaleJournals = async (sale, user_id, journalWhere, t) => {
  const entries = await JournalEntry.findAll({
    where: journalWhere,
    include: [{ model: JournalEntryLine, as: "lines" }],
    transaction: t,
  });
  const net = new Map();
  for (const e of entries) {
    for (const l of e.lines || []) {
      net.set(l.ledger_account_id, (net.get(l.ledger_account_id) || 0) + parseFloat(l.debit || 0) - parseFloat(l.credit || 0));
    }
  }
  const lines = fLedger.balanceLines([...net].map(([ledger_account_id, amt]) => (
    amt > 0 ? { ledger_account_id, debit: 0, credit: amt } : { ledger_account_id, debit: -amt, credit: 0 }
  )));
  if (lines.length < 2) return;
  await jeSvc.postJournalEntry({
    store_id: sale.store_id, date: new Date(),
    description: `Sale ${sale.invoice_number} cancelled`,
    reference_type: "sale_reversal", reference_id: sale.id,
    is_manual: 0, created_by: user_id, lines,
  }, t);
};

// Party ledger keeps its history: each row gets an opposite row instead of being deleted
const reverseSaleLedger = async (sale, user_id, ledgerWhere, t) => {
  const rows = await AccountLedger.findAll({ where: ledgerWhere, transaction: t });
  await ledger.writeEntries(rows.map((r) => ({
    store_id: sale.store_id,
    party_type: r.party_type,
    party_id: r.party_id,
    transaction_type: "sale_reversal",
    reference_type: "sale_reversal",
    reference_id: sale.id,
    debit: parseFloat(r.credit || 0),
    credit: parseFloat(r.debit || 0),
    description: `Cancelled: ${r.description || `sale ${sale.invoice_number}`}`.slice(0, 255),
    transaction_date: new Date(),
    created_by: user_id,
  })), t);
};

// Cash taken into the till for this sale goes back out
const reverseSaleCash = async (sale, user_id, t) => {
  const cashIn = parseFloat(await CashMovement.sum("amount", {
    where: {
      store_id: sale.store_id, movement_type: "cash_in", reference_id: sale.id,
      reference_type: { [Op.in]: ["sale", "sale_payment"] },
    },
    transaction: t,
  }) || 0);
  if (cashIn <= 0) return;
  const register = await CashRegister.findOne({
    where: { store_id: sale.store_id, status: "open" }, transaction: t, lock: t.LOCK.UPDATE,
  });
  if (!register) return;
  await register.update({ expected_balance: round2(parseFloat(register.expected_balance) - cashIn) }, { transaction: t });
  await CashMovement.create({
    cash_register_id: register.id, store_id: sale.store_id, user_id,
    movement_type: "cash_out", amount: cashIn,
    reference_type: "sale_reversal", reference_id: sale.id,
    notes: `Cancelled sale ${sale.invoice_number} — cash refunded`,
  }, { transaction: t });
};

// Points earned are taken back and points redeemed are returned (never below zero)
const reverseSaleLoyalty = async (sale, t) => {
  if (!sale.customer_id) return;
  const net = parseInt(await LoyaltyTransaction.sum("points", { where: { sale_id: sale.id }, transaction: t }) || 0, 10);
  if (!net) return;
  const customer = await Customer.findByPk(sale.customer_id, { attributes: ["id", "loyalty_points"], transaction: t, lock: t.LOCK.UPDATE });
  if (!customer) return;
  const current = parseInt(customer.loyalty_points, 10) || 0;
  const change = Math.max(-net, -current);
  if (!change) return;
  await customer.update({ loyalty_points: current + change }, { transaction: t });
  await LoyaltyTransaction.create({
    customer_id: sale.customer_id, sale_id: sale.id, transaction_type: "reversal",
    points: change, balance_after: current + change,
    notes: `Sale ${sale.invoice_number} cancelled`,
  }, { transaction: t });
};

// Batches a sale line was taken from, read from its stock movement ("Batches: A(2), B(3)")
const batchesUsed = async (sale_id, item, t) => {
  const moves = await StockMovement.findAll({
    where: {
      reference_type: "sale", reference_id: sale_id, movement_type: "sale",
      product_id: item.product_id, variant_id: item.variant_id || null,
    },
    attributes: ["notes"],
    transaction: t,
  });
  const used = [];
  for (const m of moves) {
    const part = String(m.notes || "").split(" | ")[0];
    if (!part.startsWith("Batches: ")) continue;
    for (const match of part.slice(9).matchAll(/(.+?)\(([\d.]+)\)(?:,\s*|$)/g)) {
      used.push({ batch_number: match[1].trim(), quantity: parseFloat(match[2]) });
    }
  }
  return used;
};

// ─── Update Sale Status ───────────────────────────────────────────────────────
const updateSaleStatus = async (id, status, user_id, store_id, cancel_notes = "") => {
  // Store-scoped callers can only touch their own store's sales; super admins (no
  // store scope) act on the sale's own store.
  const where = { id };
  if (store_id != null) where.store_id = parseInt(store_id, 10);

  let old;
  let changed = false;
  let pendingRefund = null;
  await sequelize.transaction(async (t) => {
    old = await Sale.findOne({
      where,
      include: [
        { model: SaleItem, as: "items" },
        { model: SalePayment, as: "payments" },
      ],
      lock: t.LOCK.UPDATE,
      transaction: t,
    });
    if (!old) throw new AppError("Sale not found", 404);
    if (old.status === status) return;

    const allowed = STATUS_TRANSITIONS[old.status] || [];
    const posCompleted = old.status === "completed" && old.source !== "online";
    if (!allowed.includes(status) || (posCompleted && status !== "cancelled")) {
      throw new AppError(`Cannot change an order from ${old.status} to ${status}`, 400);
    }

    const sid = old.store_id;

    if (status === "cancelled") {
      const returnCount = await Return.count({
        where: { sale_id: id, store_id: sid, status: { [Op.ne]: "cancelled" } },
        transaction: t,
      });
      if (returnCount > 0) {
        throw new AppError("Cannot cancel this sale — it has active returns. Void the returns first.", 400);
      }
    }

    const [affected] = await Sale.update(
      { status },
      { where: { id, store_id: sid, status: old.status }, transaction: t },
    );
    if (affected !== 1) throw new AppError("The order was changed by someone else. Reload and try again.", 409);
    changed = true;

    // A cancelled order gives its coupon redemption back (counted at creation, incl. pending)
    if (status === "cancelled" && old.discount_id && parseFloat(old.coupon_discount || 0) > 0) {
      await decrementUsage(old.discount_id, t);
    }

    const deducted = await stockIsDeducted(id, t);
    // Online orders that are still unpaid (COD) have no ledger/journal entries yet
    const financialsPosted = ACTIVE_STATUSES.includes(old.status)
      && !(old.source === "online" && old.payment_status !== "paid");

    // ── Forward actions ──────────────────────────────────────────────────────────
    if (ACTIVE_STATUSES.includes(status) && !deducted) {
      await executeStockActions(old, user_id, sid, t);
    }
    const onlineUnpaid = old.source === "online" && old.payment_status !== "paid";
    const codCollected = onlineUnpaid && (status === "delivered" || status === "completed");
    if (!financialsPosted && ACTIVE_STATUSES.includes(status) && (!onlineUnpaid || codCollected)) {
      // First time this sale becomes financially live. COD is cash-in-hand only when
      // it is delivered/completed; every other active status posts with its actual due.
      await executeFinancialActions(old, user_id, sid, t, codCollected);
    }

    // ── Cancellation ─────────────────────────────────────────────────────────────
    if (status !== "cancelled") return;

    // If a seller line was already paid out, recover it from the seller's next payout.
    // A pending payout simply drops the line when it is marked paid, so no clawback is
    // needed there.
    const sellerLines = (old.items || []).filter((item) => item.seller_id && item.payout_id && parseFloat(item.seller_earning || 0) > 0);
    if (sellerLines.length) {
      const payoutIds = [...new Set(sellerLines.map((item) => item.payout_id))];
      const paidPayouts = await SellerPayout.findAll({
        where: { id: { [Op.in]: payoutIds }, status: "paid" },
        attributes: ["id"],
        transaction: t,
      });
      const paidIds = new Set(paidPayouts.map((p) => p.id));
      const clawbacks = sellerLines
        .filter((item) => paidIds.has(item.payout_id))
        .map((item) => ({
          seller_id: item.seller_id,
          sale_item_id: item.id,
          return_id: null,
          store_id: sid,
          amount: Math.round(parseFloat(item.seller_earning || 0) * 100) / 100,
          notes: `Cancelled sale ${old.invoice_number}`,
        }));
      if (clawbacks.length) await SellerClawback.bulkCreate(clawbacks, { transaction: t });
    }

    if (deducted) {
      const pendingMovements = [];
      for (const item of old.items || []) {
        if (!item.product_id) continue;
        const variantId = item.variant_id || null;
        const inventory = await ProductInventory.findOne({
          where: { product_id: item.product_id, variant_id: variantId, store_id: sid },
          transaction: t, lock: t.LOCK.UPDATE,
        });
        if (!inventory) continue;

        const qty_before = parseFloat(inventory.quantity);
        const qty_restore = parseFloat(item.quantity);
        const qty_after = qty_before + qty_restore;
        await inventory.update({ quantity: qty_after }, { transaction: t });

        // Put stock back into the batches it came from; a backordered part never left a batch
        const used = await batchesUsed(id, item, t);
        if (used.length) {
          for (const u of used) {
            const batch = await ProductBatch.findOne({
              where: { product_id: item.product_id, variant_id: variantId, store_id: sid, batch_number: u.batch_number },
              order: [["id", "DESC"]],
              transaction: t, lock: t.LOCK.UPDATE,
            });
            if (batch) await batch.update({ current_quantity: parseFloat(batch.current_quantity) + u.quantity }, { transaction: t });
          }
        } else {
          // Older sales did not record their batches: newest batch, as before
          const restoreBatch = await ProductBatch.findOne({
            where: { product_id: item.product_id, variant_id: variantId, store_id: sid, is_active: 1 },
            order: [["expiry_date", "DESC"], ["id", "DESC"]],
            transaction: t, lock: t.LOCK.UPDATE,
          });
          if (restoreBatch) {
            await restoreBatch.update({ current_quantity: parseFloat(restoreBatch.current_quantity) + qty_restore }, { transaction: t });
          }
        }

        pendingMovements.push({
          product_id: item.product_id, variant_id: variantId, store_id: sid, user_id,
          movement_type: "sale_reversal", reference_type: "sale", reference_id: id,
          quantity_before: qty_before, quantity_change: qty_restore, quantity_after: qty_after,
          notes: `Cancel sale ${old.invoice_number} — stock restored`,
        });
      }
      if (pendingMovements.length) {
        await StockMovement.bulkCreate(pendingMovements, { transaction: t });
      }
    }

    if (financialsPosted) {
      const dueAmt = parseFloat(old.due_amount || 0);
      if (old.customer_id && dueAmt > 0) {
        await Customer.decrement("balance", { by: dueAmt, where: { id: old.customer_id }, transaction: t });
      }

      const { journalWhere, ledgerWhere } = await saleReversalRefs(old, t);
      await reverseSaleJournals(old, user_id, journalWhere, t);
      await reverseSaleLedger(old, user_id, ledgerWhere, t);
      await reverseSaleCash(old, user_id, t);
      await reverseSaleLoyalty(old, t);
    }

    if (old.source === "online" && old.payment_status === "paid") {
      pendingRefund = await onlineRefundFor(old, t);
      await Sale.update(
        { payment_status: "refunded", refund_status: pendingRefund ? "pending" : "manual", refund_reference: null },
        { where: { id }, transaction: t },
      );
    }
  });

  if (!changed) return getSaleById(id);

  if (pendingRefund) await sendOnlineRefund(id, pendingRefund);

  await auditLog.log({
    store_id: old.store_id, user_id, module: "sales", action: "update",
    reference_type: "sale", reference_id: id,
    old_values: { status: old.status },
    new_values: cancel_notes ? { status, cancel_reason: cancel_notes } : { status },
  });

  // Customer SMS/email for online orders (after commit; failures are only logged)
  const event = orderNotifications.eventForStatus(status);
  if (event) orderNotifications.notifyInBackground(id, event);

  return getSaleById(id);
};

// ─── Add Payment To Existing Sale ────────────────────────────────────────────
const addPaymentToSale = async (id, data, user_id, store_id = null) => {
  const { payment_method, amount, reference_number, notes, payment_date } = data;

  const where = { id };
  if (store_id != null) where.store_id = parseInt(store_id, 10);
  const payAmount = round2(amount);
  if (payment_method === "credit") throw new AppError("Credit is not a way to receive a payment", 400);

  const sale = await sequelize.transaction(async (t) => {
    const sale = await Sale.findOne({ where, lock: t.LOCK.UPDATE, transaction: t });
    if (!sale) throw new AppError("Sale not found", 404);

    const currentDue = parseFloat(sale.due_amount);
    if (payAmount > currentDue + 0.01) {
      throw new AppError(
        `Payment ₹${payAmount} exceeds outstanding due ₹${currentDue}`,
        400,
      );
    }
    await SalePayment.create(
      {
        sale_id: id,
        payment_method,
        payment_source_name: data.payment_source_name || null,
        amount: payAmount,
        reference_number: reference_number || null,
        notes: notes || null,
        payment_date: payment_date || new Date(),
      },
      { transaction: t },
    );

    const new_paid = parseFloat(sale.paid_amount) + payAmount;
    const new_due = Math.max(0, parseFloat(sale.total_amount) - new_paid);
    const new_ps = new_due <= 0 ? "paid" : "partial";

    await sale.update({ paid_amount: new_paid, due_amount: new_due, payment_status: new_ps }, { transaction: t });

    // ─── Update Cash Register for cash payments ───────────────────────────
    if ((payment_method || "").toLowerCase() === "cash") {
      const register = await CashRegister.findOne({
        where: { store_id: sale.store_id, status: "open" },
        transaction: t,
        lock: t.LOCK.UPDATE,
      });
      if (register) {
        const newBalance = parseFloat(register.expected_balance) + payAmount;
        await register.update({ expected_balance: newBalance }, { transaction: t });
        await CashMovement.create({
          cash_register_id: register.id,
          store_id: sale.store_id,
          user_id,
          movement_type: "cash_in",
          amount: payAmount,
          reference_type: "sale_payment",
          reference_id: id,
          notes: `Payment on Sale #${id}`,
        }, { transaction: t });
      }
    }

    if (sale.customer_id) {
      await Customer.decrement("balance", {
        by: payAmount,
        where: { id: sale.customer_id },
        transaction: t,
      });

      await ledger.writeEntries(
        [
          {
            store_id: sale.store_id,
            party_type:
              payment_method === "bank" ||
              payment_method === "card" ||
              payment_method === "upi"
                ? "bank"
                : "cash",
            transaction_type: "customer_payment",
            // sale id, not a customer_payments row id
            reference_type: "sale_payment",
            reference_id: id,
            debit: payAmount,
            credit: 0,
            description: `Payment on Sale #${id} via ${payment_method}`,
            transaction_date: payment_date || new Date(),
            created_by: user_id,
          },
          {
            store_id: sale.store_id,
            party_type: "customer",
            party_id: sale.customer_id,
            transaction_type: "customer_payment",
            // sale id, not a customer_payments row id
            reference_type: "sale_payment",
            reference_id: id,
            debit: 0,
            credit: payAmount,
            description: `Payment on Sale #${id} via ${payment_method}`,
            transaction_date: payment_date || new Date(),
            created_by: user_id,
          },
        ],
        t,
      );

      await fLedger.postNamedJE({
        store_id: sale.store_id, reference_type: "sale_payment", reference_id: id,
        date: payment_date || new Date(),
        description: `Payment on Sale #${id}`,
        namedLines: [
          { mappingKey: fLedger.paymentMethodToMappingKey(payment_method), debit: payAmount, credit: 0 },
          { mappingKey: "default_debtor",                     debit: 0, credit: payAmount },
        ],
        user_id,
      }, t);
    } else {
      const mappingKey = fLedger.paymentMethodToMappingKey(payment_method);
      await ledger.writeEntries(
        [
          {
            store_id: sale.store_id,
            party_type: "cash",
            transaction_type: "sale_payment",
            reference_type: "sale_payment",
            reference_id: id,
            debit: payAmount,
            credit: 0,
            description: `Payment on Sale #${id} via ${payment_method}`,
            transaction_date: payment_date || new Date(),
            created_by: user_id,
          },
          {
            store_id: sale.store_id,
            party_type: "sales",
            transaction_type: "sale_payment",
            reference_type: "sale_payment",
            reference_id: id,
            debit: 0,
            credit: payAmount,
            description: `Payment on Sale #${id} via ${payment_method}`,
            transaction_date: payment_date || new Date(),
            created_by: user_id,
          },
        ],
        t,
      );

      await fLedger.postNamedJE({
        store_id: sale.store_id, reference_type: "sale_payment", reference_id: id,
        date: payment_date || new Date(),
        description: `Payment on Sale #${id}`,
        namedLines: [
          { mappingKey, debit: payAmount, credit: 0 },
          { mappingKey: "sales_products", debit: 0, credit: payAmount },
        ],
        user_id,
      }, t);
    }

    return sale;
  });

  await auditLog.log({
    store_id: sale.store_id || store_id,
    user_id,
    module: "sales",
    action: "payment",
    reference_type: "sale",
    reference_id: id,
    new_values: { amount: payAmount, payment_method },
  });

  return getSaleById(id);
};

// ─── Get Sales Stats (for dashboard cards) ───────────────────────────────────
const getSalesStats = async ({ store_id, from, to, status, source } = {}) => {
  const where = store_id ? { store_id } : {};
  if (status) where.status = status;
  if (source) where.source = source;
  if (from || to) {
    where.sale_date = {};
    if (from) {
      where.sale_date[Op.gte] = from + " 00:00:00";
    }
    if (to) {
      where.sale_date[Op.lte] = to + " 23:59:59";
    }
  }

  const rows = await Sale.findAll({
    where,
    attributes: ["status", "total_amount", "paid_amount", "due_amount"],
    raw: true,
  });

  let total_orders = rows.filter((r) => r.status !== "cancelled" || status === "cancelled").length;
  let total_revenue = 0;
  let total_collected = 0;
  let total_due = 0;

  rows.forEach((r) => {
    if (r.status !== "cancelled") {
      total_revenue  += parseFloat(r.total_amount  || 0);
      total_collected += parseFloat(r.paid_amount  || 0);
      total_due       += parseFloat(r.due_amount   || 0);
    }
  });

  return {
    total_orders,
    total_revenue:   parseFloat(total_revenue.toFixed(2)),
    total_collected: parseFloat(total_collected.toFixed(2)),
    total_due:       parseFloat(total_due.toFixed(2)),
  };
};

module.exports = {
  calculateItem,
  generateInvoiceNumber,
  getAllSales,
  getSaleById,
  getByInvoiceNumber,
  createSale,
  updateSaleStatus,
  addPaymentToSale,
  getSalesStats,
};
