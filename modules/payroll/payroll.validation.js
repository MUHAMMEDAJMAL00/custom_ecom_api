"use strict";

const Joi = require("joi");

const money = Joi.number().min(0).max(100000000).precision(2);
const id = Joi.number().integer().positive();
const month = Joi.string().pattern(/^\d{4}-(0[1-9]|1[0-2])$/).messages({ "string.pattern.base": "salary_month must look like 2026-11" });
const date = Joi.string().isoDate();
const method = Joi.string().trim().max(40);
const notes = Joi.string().trim().max(500).allow("", null);
const line = Joi.object({ label: Joi.string().trim().max(80).required(), amount: money.required() });

const createRun = Joi.object({
  employee_id: id.required(),
  salary_month: month.required(),
  gross_salary: money.required(),
  allowances: Joi.array().items(line).max(50).default([]),
  deductions: Joi.array().items(line).max(50).default([]),
  advance_deducted: money.default(0),
  payment_method: method,
  payment_date: date,
  notes,
});

const bulkRun = Joi.object({
  items: Joi.array().min(1).max(200).required().items(Joi.object({
    employee_id: id.required(),
    salary_month: month.required(),
    gross_salary: money,
    advance_deducted: money.default(0),
    payment_method: method,
    payment_date: date,
    notes,
  })),
});

const createAdvance = Joi.object({
  employee_id: id.required(),
  amount: money.greater(0).required(),
  date,
  payment_method: method,
  notes,
});

module.exports = { createRun, bulkRun, createAdvance };
