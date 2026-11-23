const { DataTypes } = require("sequelize");
const { newPublicId } = require("../../utils/publicId");

module.exports = (sequelize) => {
  const Sale = sequelize.define(
    "Sale",
    {
      tenant_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: "tenants", key: "id" }, onDelete: "CASCADE" },
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      // Random id the storefront uses for orders instead of the numeric id
      public_id: { type: DataTypes.STRING(16), allowNull: true, defaultValue: newPublicId },
      invoice_number: {
        type: DataTypes.STRING(50),
        allowNull: false,
      },
      store_id: { type: DataTypes.INTEGER, allowNull: false },
      user_id: { type: DataTypes.INTEGER, allowNull: false },
      customer_id: { type: DataTypes.INTEGER },
      quotation_id: { type: DataTypes.INTEGER },
      sale_date: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
      status: {
        type: DataTypes.ENUM("completed", "pending", "cancelled", "returned", "partial_return", "confirmed", "processing", "shipped", "delivered"),
        defaultValue: "completed",
      },
      source: { type: DataTypes.STRING(20), defaultValue: "pos" },
      subtotal: { type: DataTypes.DECIMAL(12, 2), defaultValue: 0.0 },
      discount_type: { type: DataTypes.STRING(10), defaultValue: "none" },
      discount_value: { type: DataTypes.DECIMAL(10, 2), defaultValue: 0.0 },
      discount_amount: { type: DataTypes.DECIMAL(12, 2), defaultValue: 0.0 },
      tax_amount: { type: DataTypes.DECIMAL(12, 2), defaultValue: 0.0 },
      shipping_charge: { type: DataTypes.DECIMAL(12, 2), defaultValue: 0.0 },
      shipping_cost: { type: DataTypes.DECIMAL(12, 2), defaultValue: 0.0 },
      round_off: { type: DataTypes.DECIMAL(5, 2), defaultValue: 0.0 },
      total_amount: { type: DataTypes.DECIMAL(12, 2), defaultValue: 0.0 },
      total_cost: { type: DataTypes.DECIMAL(12, 2), defaultValue: 0.0 },
      paid_amount: { type: DataTypes.DECIMAL(12, 2), defaultValue: 0.0 },
      due_amount: { type: DataTypes.DECIMAL(12, 2), defaultValue: 0.0 },
      payment_status: {
        type: DataTypes.ENUM("unpaid", "paid", "partial", "refunded"),
        defaultValue: "unpaid",
      },
      notes: { type: DataTypes.TEXT },
      invoice_tax_mode: { type: DataTypes.STRING(20), defaultValue: "product" },
      invoice_tax_group_id: { type: DataTypes.INTEGER, allowNull: true },
      invoice_tax_percentage: { type: DataTypes.DECIMAL(5, 2), allowNull: true },
      invoice_tax_amount: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
      // Promo/coupon redeemed on this sale (see migration 20240115)
      discount_id: { type: DataTypes.INTEGER, allowNull: true },
      coupon_code: { type: DataTypes.STRING(50), allowNull: true },
      coupon_discount: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0.0 },
      // Delivery address snapshot for online orders (see migration 20240121)
      shipping_name: { type: DataTypes.STRING(100), allowNull: true },
      shipping_phone: { type: DataTypes.STRING(20), allowNull: true },
      shipping_address: { type: DataTypes.TEXT, allowNull: true },
      shipping_city: { type: DataTypes.STRING(100), allowNull: true },
      shipping_state: { type: DataTypes.STRING(100), allowNull: true },
      shipping_postal_code: { type: DataTypes.STRING(20), allowNull: true },
      shipping_country: { type: DataTypes.STRING(60), allowNull: true },
      refund_status: { type: DataTypes.STRING(20), allowNull: true },
      refund_reference: { type: DataTypes.STRING(100), allowNull: true },
      // Set when the sale's ledger/journal/cash effects have been posted. Pending COD
      // orders stay 0 until delivery, so reports never count money that is not real yet.
      financials_posted: { type: DataTypes.TINYINT(1), allowNull: false, defaultValue: 0 },
      financials_posted_at: { type: DataTypes.DATE, allowNull: true },
    },
    {
      tableName: "sales",
      underscored: true,
      
      paranoid: true,
      indexes: [
        { fields: ["store_id", "sale_date"] },
        { fields: ["store_id", "status"] },
        { fields: ["store_id", "payment_status"] },
        { fields: ["customer_id"] },
        { fields: ["tenant_id", "invoice_number"], unique: true },
      ],
    },
  );

  Sale.associate = (models) => {
    Sale.belongsTo(models.Store, { foreignKey: "store_id" });
    Sale.belongsTo(models.User, { foreignKey: "user_id" });
    Sale.belongsTo(models.Customer, { foreignKey: "customer_id" });
    Sale.belongsTo(models.TaxGroup, { foreignKey: "invoice_tax_group_id", as: "TaxGroup" });
    Sale.hasMany(models.SaleItem, { foreignKey: "sale_id", as: "items" });
    Sale.hasMany(models.SalePayment, { foreignKey: "sale_id", as: "payments" });
    Sale.hasMany(models.Return, { foreignKey: "sale_id" });
  };

  return Sale;
};
