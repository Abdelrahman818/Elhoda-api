const Joi = require('joi');

function shippingRateValidation(req, res, next) {
  const schema = Joi.object({
    rates: Joi.array().items(Joi.object({
      governorate: Joi.string().trim().min(1).max(80).required(),
      fee: Joi.number().min(0).max(100000).required(),
    }).unknown(false)).max(100).required(),
  }).unknown(false);

  const { error, value } = schema.validate(req.body);
  if (error) {
    return res.status(400).json({
      successful: false,
      msg: error.details[0].message,
    });
  }

  const names = value.rates.map(({ governorate }) => governorate.toLocaleLowerCase());
  if (new Set(names).size !== names.length) {
    return res.status(400).json({
      successful: false,
      msg: 'Governorates must be unique',
    });
  }

  req.body = value;
  return next();
}

module.exports = shippingRateValidation;
