const bcrypt = require('bcrypt');
const Joi = require('joi');
const Users = require('../models/Users');

const passwordHashRounds = 12;

const configuredAdminSchema = Joi.object({
  email: Joi.string().trim().email({ tlds: { allow: false } }).lowercase().max(254).required(),
  password: Joi.string().min(12).max(72).required(),
}).unknown(false);

function getConfiguredInitialAdminCredentials(env = process.env) {
  const email = env.INITIAL_ADMIN_EMAIL?.trim().toLowerCase();
  const password = env.INITIAL_ADMIN_PASSWORD;
  if (!email && !password) return null;

  const { error, value } = configuredAdminSchema.validate({ email, password });
  if (error || Buffer.byteLength(password || '', 'utf8') > 72) {
    throw new Error('INITIAL_ADMIN_EMAIL and a 12-to-72-byte INITIAL_ADMIN_PASSWORD are required together');
  }

  return {
    email: value.email,
    password: value.password,
    name: env.INITIAL_ADMIN_NAME?.trim() || value.email.split('@')[0],
  };
}

async function ensureConfiguredInitialSuperAdmin({
  env = process.env,
  UsersModel = Users,
} = {}) {
  const credentials = getConfiguredInitialAdminCredentials(env);
  if (!credentials) return null;

  let user = await UsersModel.findOne({ email: credentials.email });
  if (user && user.isAdmin !== true) {
    throw new Error('Configured initial administrator email already belongs to a non-admin account');
  }

  if (!user) {
    try {
      user = await UsersModel.create({
        name: credentials.name,
        email: credentials.email,
        pwd: await bcrypt.hash(credentials.password, passwordHashRounds),
        isAdmin: true,
        isSuperAdmin: true,
      });
    } catch (error) {
      if (error.code !== 11000) throw error;
      user = await UsersModel.findOne({ email: credentials.email });
      if (!user || user.isAdmin !== true) throw error;
    }
  }

  if (user.isAdmin !== true) {
    throw new Error('Configured initial administrator account is not an administrator');
  }

  if (user.isSuperAdmin !== true || user.isActive === false) {
    user.isAdmin = true;
    user.isSuperAdmin = true;
    user.isActive = true;
    await user.save();
  }

  await UsersModel.updateMany(
    { isSuperAdmin: true, _id: { $ne: user._id } },
    { $set: { isSuperAdmin: false } },
  );
  return user;
}

module.exports = {
  ensureConfiguredInitialSuperAdmin,
  getConfiguredInitialAdminCredentials,
};
