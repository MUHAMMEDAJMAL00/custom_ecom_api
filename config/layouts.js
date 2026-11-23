"use strict";

const Joi = require("joi");
const { LAYOUT_TEMPLATES, RETIRED_LAYOUTS } = require("./constants");

const ACCEPTED = [...LAYOUT_TEMPLATES, ...Object.keys(RETIRED_LAYOUTS)];

/** The layout a stored template key renders: retired keys map to their replacement. */
const resolveLayout = (key) => RETIRED_LAYOUTS[key]?.layout ?? key;

/**
 * Layout field for request bodies. Retired keys are still accepted (older admin screens may
 * send one) and are saved as their replacement layout. Not `.valid()`: Joi skips custom
 * rules for values on an allow-list, so the key would be saved unconverted.
 */
const layoutTemplate = () =>
  Joi.string()
    .custom((value, helpers) =>
      ACCEPTED.includes(value) ? resolveLayout(value) : helpers.error("any.only", { valids: LAYOUT_TEMPLATES }))
    .messages({ "any.only": `layout_template must be one of: ${LAYOUT_TEMPLATES.join(", ")}` });

module.exports = { resolveLayout, layoutTemplate };
