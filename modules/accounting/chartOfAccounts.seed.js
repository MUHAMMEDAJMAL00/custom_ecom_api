"use strict";

const { Store, AccountCategory, LedgerAccount, LedgerAccountMapping } = require("../../database/index");

// Default chart of accounts per branch — the lists from MySkin
// modules/stores/stores.service.js (_seedDefaultAccounts), now tenant-scoped.
// Runs when a shop with `accounting` is provisioned, when `accounting` is enabled
// later, and when such a shop adds a branch. Idempotent (findOrCreate).

const DEFAULT_CATEGORIES = [
  { name: "Current Asset",     group: "Asset"       },
  { name: "Fixed Asset",       group: "Asset"       },
  { name: "Cash in Hand",      group: "Asset"       },
  { name: "Sundry Debtors",    group: "Asset"       },
  { name: "Current Liability", group: "Liability"   },
  { name: "Future Liability",  group: "Liability"   },
  { name: "Sundry Creditors",  group: "Liability"   },
  { name: "Depreciation",      group: "Expenditure" },
  { name: "Direct Expenses",   group: "Expenditure" },
  { name: "Sales",             group: "Income"      },
  { name: "Income",            group: "Income"      },
  { name: "Capital Account",   group: "Equity"      },
];

const DEFAULT_ACCOUNTS = [
  ["Cash",                    "Current Asset"    ],
  ["Bank/Current Account",    "Current Asset"    ],
  ["Stock In Hand",           "Current Asset"    ],
  ["Staff Advances",          "Current Asset"    ],
  ["Fixed Asset",             "Fixed Asset"      ],
  ["Default Debtor",          "Sundry Debtors"   ],
  ["Default Creditor",        "Sundry Creditors" ],
  ["GST Payable",             "Current Liability"],
  ["Sales Products",          "Sales"            ],
  ["Sales Return",            "Sales"            ],
  ["Purchases Products",      "Direct Expenses"  ],
  ["Purchase Return",         "Direct Expenses"  ],
  ["Depreciation",            "Depreciation"     ],
  ["Salary Expense",          "Direct Expenses"  ],
  ["General Expenses",        "Direct Expenses"  ],
  ["Cost of Goods Sold",      "Direct Expenses"  ],
  ["Other Income",            "Income"           ],
  ["Opening Balance Equity",  "Capital Account"  ],
  ["GST Input Credit",        "Current Asset"    ],
  ["Seller Payable",          "Current Liability"],
  ["Loyalty Points Payable",  "Current Liability"],
];

const DEFAULT_MAPPINGS = [
  ["payment_cash",             "Cash"               ],
  ["payment_bank",             "Bank/Current Account"],
  ["payment_loyalty",          "Loyalty Points Payable"],
  ["sales_products",           "Sales Products"     ],
  ["sale_tax_payable",         "GST Payable"        ],
  ["sale_receivable",          "Default Debtor"     ],
  ["sale_return",              "Sales Return"       ],
  ["purchase_cost",            "Purchases Products" ],
  ["purchase_tax_credit",      "GST Input Credit"   ],
  ["purchase_payable",         "Default Creditor"   ],
  ["purchase_return",          "Purchase Return"    ],
  ["cash_account",             "Cash"               ],
  ["bank_account",             "Bank/Current Account"],
  ["stock_in_hand",            "Stock In Hand"      ],
  ["fixed_asset",              "Fixed Asset"        ],
  ["staff_advances",           "Staff Advances"     ],
  ["salary_expense",           "Salary Expense"     ],
  ["general_expenses",         "General Expenses"   ],
  ["cost_of_goods_sold",       "Cost of Goods Sold" ],
  ["other_income",             "Other Income"       ],
  ["depreciation",             "Depreciation"       ],
  ["default_debtor",           "Default Debtor"     ],
  ["default_creditor",         "Default Creditor"   ],
  ["seller_payable",           "Seller Payable"     ],
  ["opening_balance_equity",   "Opening Balance Equity"],
];

async function seedBranchAccounts(tenantId, storeId, transaction) {
  for (const cat of DEFAULT_CATEGORIES) {
    await AccountCategory.findOrCreate({
      where: { tenant_id: tenantId, store_id: storeId, name: cat.name },
      defaults: { tenant_id: tenantId, store_id: storeId, name: cat.name, group: cat.group },
      transaction,
    });
  }

  for (const [accName, catName] of DEFAULT_ACCOUNTS) {
    const category = await AccountCategory.findOne({ where: { tenant_id: tenantId, store_id: storeId, name: catName }, transaction });
    if (!category) continue;
    await LedgerAccount.findOrCreate({
      where: { tenant_id: tenantId, store_id: storeId, name: accName },
      defaults: { tenant_id: tenantId, store_id: storeId, category_id: category.id, name: accName, opening_balance: 0, is_active: 1 },
      transaction,
    });
  }

  for (const [mappingKey, accName] of DEFAULT_MAPPINGS) {
    const account = await LedgerAccount.findOne({ where: { tenant_id: tenantId, store_id: storeId, name: accName }, transaction });
    if (!account) continue;
    await LedgerAccountMapping.findOrCreate({
      where: { store_id: storeId, mapping_key: mappingKey },
      defaults: { tenant_id: tenantId, store_id: storeId, mapping_key: mappingKey, ledger_account_id: account.id },
      transaction,
    });
  }
}

/** Seeds every branch of the tenant (used when accounting is switched on later). */
async function seedTenantAccounts(tenantId, transaction) {
  const branches = await Store.findAll({ where: { tenant_id: tenantId }, attributes: ["id"], transaction });
  for (const branch of branches) await seedBranchAccounts(tenantId, branch.id, transaction);
  return branches.length;
}

module.exports = { seedBranchAccounts, seedTenantAccounts, DEFAULT_ACCOUNTS };
